import { useCallback, useState, type Ref } from 'react';
import { Theodore, type TheodoreProps } from 'theodore-js';
import { nativeToUnified } from '../utils';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';

const SelectedEmojis = [
  { name: '😀', path: '1f600' },
  { name: '😂', path: '1f602' },
  { name: '❤️', path: '2764-fe0f' },
  { name: '😭', path: '1f62d' },
  { name: '👍', path: '1f44d' },
  { name: '🥰', path: '1f970' },
  { name: '✨', path: '2728' },
  { name: '🎉', path: '1f389' },
  { name: '🫡', path: '1fae1' },
  { name: '😍', path: '1f60d' },
  { name: '🤡', path: '1f921' },
  { name: '😱', path: '1f631' },
];

const emojiSets = {
  ios: {
    name: 'iOS Emojis',
    dirname: 'ios',
    type: 'webp',
  },
  android: {
    name: 'Android Emojis',
    dirname: 'android',
    type: 'webp',
  },
  labubu: {
    name: 'Labubu Emojis',
    dirname: 'labubu',
    type: 'png',
  },
  animated: {
    name: 'Animated Emojis',
    dirname: 'animated',
    type: 'gif',
  },
};

type DemoEditorProps = TheodoreProps & {
  editorRef?: Ref<HTMLDivElement>;
  onInsertEmoji: (emoji: string) => void;
};

export function DemoEditor({
  editorRef,
  onInsertEmoji,
  children,
  ...props
}: DemoEditorProps) {
  const [selectedSet, setSelectedSet] =
    useState<keyof typeof emojiSets>('labubu');

  const renderEmoji = useCallback(
    (emoji: string) => {
      if (emoji == '') return <></>;

      if (['labubu', 'animated'].includes(selectedSet)) {
        const isInSelectedEmojis = SelectedEmojis.some((e) => e.name === emoji);
        if (!isInSelectedEmojis) {
          const path = `/${emojiSets[selectedSet].dirname}/no-emoji.png`;
          return <img src={path} className="w-6 h-6" alt={emoji} />;
        }
      }

      const unified = nativeToUnified(emoji);

      const path = `/${emojiSets[selectedSet].dirname}/${unified}.${emojiSets[selectedSet].type}`;
      return <img src={path} className="w-6 h-6" alt={emoji} />;
    },
    [selectedSet],
  );

  return (
    <>
      <Theodore
        ref={editorRef}
        renderEmoji={renderEmoji}
        className="min-h-[100px] p-4 border-2 border-violet-200 rounded-lg focus:outline-none focus:border-violet-400 bg-white text-gray-800"
        placeholderClassName="landing-demo-placeholder"
        placeholder="Start typing..."
        role="textbox"
        aria-multiline="true"
        style={{ fontSize: '16px', lineHeight: '24px' }}
        maxLines={3}
        {...props}
      />
      {children}
      <div className="flex items-center justify-between">
        <p className="text-sm text-gray-600">Emoji style:</p>
        <Select
          value={selectedSet}
          onValueChange={(value) =>
            setSelectedSet(value as keyof typeof emojiSets)
          }
        >
          <SelectTrigger
            aria-label="Select emoji style"
            className="w-[180px] fit-content-select"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(emojiSets).map(([key, value]) => (
              <SelectItem key={key} value={key}>
                {value.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="landing-demo-emojis flex flex-wrap gap-2">
        {SelectedEmojis.map((emoji) => (
          <button
            key={emoji.name}
            type="button"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => onInsertEmoji(emoji.name)}
            className="text-2xl hover:scale-125 transition-transform p-2 rounded hover:bg-violet-50"
          >
            <img
              src={`/${selectedSet}/${emoji.path}.${emojiSets[selectedSet].type}`}
              alt={emoji.name}
              className="w-8 h-8"
            />
          </button>
        ))}
      </div>
    </>
  );
}
