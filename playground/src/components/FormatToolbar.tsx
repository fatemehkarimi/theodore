import { useEffect, useState, type RefObject } from 'react';
import {
  getSelectionFormat,
  type EditorSelection,
  type EditorState,
  type TextFormatType,
  type TheodoreHandle,
} from 'theodore-js';
import styles from '../App.module.scss';

type FormatToolbarProps = {
  editorState: EditorState;
  theodoreRef: RefObject<TheodoreHandle>;
};

const FORMAT_BUTTONS: {
  format: TextFormatType;
  label: string;
  className: string;
}[] = [
  { format: 'bold', label: 'B', className: styles.formatButtonBold },
  { format: 'italic', label: 'I', className: styles.formatButtonItalic },
];

const FormatToolbar = ({ editorState, theodoreRef }: FormatToolbarProps) => {
  const [selection, setSelection] = useState<EditorSelection>(null);
  const subscribeToEditorState = editorState.subscribe;

  useEffect(
    () => subscribeToEditorState({ onSelectionChange: setSelection }),
    [subscribeToEditorState],
  );

  const activeFormats = getSelectionFormat(editorState.tree, selection);

  return (
    <div className={styles.formatToolbar}>
      {FORMAT_BUTTONS.map(({ format, label, className }) => (
        <button
          key={format}
          type="button"
          className={[
            styles.copyButton,
            styles.formatButton,
            className,
            activeFormats[format] && styles.formatButtonActive,
          ]
            .filter(Boolean)
            .join(' ')}
          aria-label={`Toggle ${format}`}
          aria-pressed={activeFormats[format]}
          data-testid={`format-${format}`}
          // keeps the focus and the selection in the editor
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => theodoreRef.current?.toggleFormat(format)}
        >
          {label}
        </button>
      ))}
    </div>
  );
};

export { FormatToolbar };
