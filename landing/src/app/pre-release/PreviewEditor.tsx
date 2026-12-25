'use client';

import { Bold, Italic, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  getSelectionFormat,
  isEditorSelectionCollapsed,
  useEditorState,
  type EditorSelection,
  type TextFormatState,
  type TextFormatType,
  type TheodoreHandle,
} from 'theodore-js';
import { DemoEditor } from '@/components/DemoEditor';
import { Card } from '@/components/ui/card';
import styles from './page.module.css';

const formats = [
  { format: 'bold', Icon: Bold },
  { format: 'italic', Icon: Italic },
] as const;

export function PreviewEditor() {
  const editorState = useEditorState();
  const editorRef = useRef<HTMLDivElement>(null);
  const theodoreRef = useRef<TheodoreHandle>(null);
  const [selection, setSelection] = useState<EditorSelection>(null);
  const [pending, setPending] = useState<TextFormatState | null>(null);
  const { subscribe, tree } = editorState;

  useEffect(
    () =>
      subscribe({
        onSelectionChange(next) {
          setSelection(next);
          setPending(null);
        },
      }),
    [subscribe],
  );

  const active = pending ?? getSelectionFormat(tree, selection);

  const toggleFormat = (format: TextFormatType) => {
    editorRef.current?.focus();
    theodoreRef.current?.toggleFormat(format);
    // At a caret the tree reflects the new format only after typing.
    const current = editorState.selectionHandle.getSelection();
    if (isEditorSelectionCollapsed(current)) {
      setPending({ ...active, [format]: !active[format] });
    }
  };

  return (
    <Card className="landing-demo-card p-6">
      <div
        className={styles.toolbar}
        role="group"
        aria-label="Text formatting"
        onPointerDown={(event) => event.preventDefault()}
      >
        {formats.map(({ format, Icon }) => (
          <button
            type="button"
            key={format}
            aria-label={format === 'bold' ? 'Bold' : 'Italic'}
            aria-pressed={active[format]}
            onClick={() => toggleFormat(format)}
          >
            <Icon size={20} aria-hidden="true" />
          </button>
        ))}
        <button type="button" onClick={() => theodoreRef.current?.undo()}>
          <Undo2 size={18} aria-hidden="true" />
          Undo
        </button>
      </div>
      <DemoEditor
        editorState={editorState}
        editorRef={editorRef}
        theodoreRef={theodoreRef}
        aria-label="Preview editor"
        maxLines={6}
        onInsertEmoji={(emoji) => theodoreRef.current?.insertEmoji(emoji)}
      />
    </Card>
  );
}
