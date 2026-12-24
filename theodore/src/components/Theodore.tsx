import React, {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from 'react';
import { useController } from '../controller/useController';
import { isEditorEmpty } from '../controller/useEditorState';
import ParagraphNode from '../nodes/paragraphNode/ParagraphNode';
import { TextNode } from '../nodes/textNode/TextNode';
import { isRTL } from '../rtl';
import type {
  EditorState,
  RenderEmoji,
  SuggestionHintProps,
  TheodoreHandle,
} from '../types';
import { computeLineHeightPx } from '../utils';
import { SuggestionHint as SuggestionHintFC } from './SuggestionHint';
import { useSuggestionHandlers } from '../controller/suggestion/useSuggestionHandlers';

type Props = Omit<
  React.DetailedHTMLProps<React.HTMLAttributes<HTMLDivElement>, HTMLDivElement>,
  'contentEditable' | 'onKeyDown' | 'onPaste' | 'onCut'
> & {
  editorState: EditorState;
  renderEmoji?: RenderEmoji;
  placeholder?: string | React.ReactNode;
  wrapperClassName?: string;
  placeholderClassName?: string;
  maxLines?: number;
  defaultDirection?: 'ltr' | 'rtl';
  theodoreRef?: React.Ref<TheodoreHandle>;
  shouldSuppressFocus?: boolean;
  suggestion?: string;
  suggestionHint?: React.FC<SuggestionHintProps> | null;
};
const Theodore = React.forwardRef<HTMLDivElement, Props>(
  (incomingProps, ref) => {
    const hasSuggestionHint = 'suggestionHint' in incomingProps;
    const {
      className,
      renderEmoji,
      editorState,
      placeholder,
      wrapperClassName,
      placeholderClassName,
      maxLines,
      defaultDirection = 'ltr',
      style,
      theodoreRef,
      shouldSuppressFocus,
      suggestion,
      suggestionHint,
      ...props
    } = incomingProps;
    const SuggestionHint = hasSuggestionHint
      ? suggestionHint
      : SuggestionHintFC;
    const { tree } = editorState;
    const isEmpty = isEditorEmpty(tree);
    const inputRef = useRef<HTMLDivElement | null>(null);
    const [maxHeight, setMaxHeight] = React.useState<number | null>(null);
    const [remountKey, setRemountKey] = React.useState(0);
    const {
      acceptSuggestion,
      rejectSuggestion,
      insertEmoji,
      handleKeyDown,
      handleOnBeforeInput,
      handleOnInput,
      handleSelectionChange,
      handlePaste,
      handleCut,
      handleInsertSuggestion,
      clearAndSetContent,
      resetEditor,
      formatText,
      undo,
    } = useController(inputRef, setRemountKey, editorState, renderEmoji);
    useSuggestionHandlers(
      inputRef,
      acceptSuggestion,
      rejectSuggestion,
      editorState,
    );

    useImperativeHandle(theodoreRef, () => {
      return {
        insertEmoji: (emoji) => {
          insertEmoji(emoji);
        },
        setContent: (content: string) => {
          clearAndSetContent(content);
        },
        resetEditor: () => {
          resetEditor();
        },
        acceptSuggestion: () => {
          acceptSuggestion();
        },
        rejectSuggestion: () => {
          rejectSuggestion();
        },
        toggleFormat: (format) => {
          formatText(format);
        },
        undo: () => {
          undo();
        },
      };
    }, [
      acceptSuggestion,
      clearAndSetContent,
      formatText,
      insertEmoji,
      rejectSuggestion,
      resetEditor,
      undo,
    ]);

    useEffect(() => {
      document.addEventListener('selectionchange', handleSelectionChange);
      return () =>
        document.removeEventListener('selectionchange', handleSelectionChange);
    }, [handleSelectionChange]);

    useEffect(() => {
      inputRef.current?.addEventListener('beforeinput', handleOnBeforeInput);
      return () =>
        inputRef.current?.removeEventListener(
          'beforeinput',
          handleOnBeforeInput,
        );
    }, [handleOnBeforeInput]);

    useEffect(() => {
      inputRef.current?.addEventListener('input', handleOnInput);

      return () =>
        inputRef.current?.removeEventListener('input', handleOnInput);
    }, [handleOnInput]);

    useEffect(() => {
      if (maxLines == null || maxLines <= 0) return;
      const element = inputRef.current;
      if (!element) return;
      const computedStyle = window.getComputedStyle(element);
      const lineHeightPx = computeLineHeightPx(computedStyle);
      setMaxHeight(
        lineHeightPx != null && Number.isFinite(lineHeightPx)
          ? lineHeightPx * maxLines
          : null,
      );
    }, [maxLines]);

    useEffect(() => {
      const input = inputRef.current!;

      function suppressFocus() {
        input.blur();
      }

      if (shouldSuppressFocus) {
        input.addEventListener('focus', suppressFocus);
      }

      return () => {
        input.removeEventListener('focus', suppressFocus);
      };
    }, [shouldSuppressFocus]);

    useEffect(() => {
      if (suggestion) {
        handleInsertSuggestion(suggestion);
      }
    }, [suggestion]);

    const setRefs = React.useCallback(
      (node: HTMLDivElement | null) => {
        inputRef.current = node;
        if (typeof ref === 'function') {
          ref(node);
        } else if (ref) {
          (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
        }
      },
      [ref],
    );

    useLayoutEffect(() => {
      if (props.autoFocus) inputRef.current?.focus();
      else inputRef.current?.blur();
    }, [props.autoFocus]);

    return (
      <div
        className={['theodore_wrapper', wrapperClassName]
          .filter(Boolean)
          .join(' ')}
      >
        <div
          className={`theodore_contentEditable ${className ?? ''}`}
          contentEditable="true"
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onCut={handleCut}
          ref={setRefs}
          style={{
            ...(maxHeight != null ? { maxHeight: `${maxHeight}px` } : {}),
            ...style,
          }}
          {...props}
          key={`theodore-key-${remountKey}`}
          suppressContentEditableWarning
        >
          {tree?.map((subtree) => {
            if (subtree.length == 0) throw new Error('Subtree is empty');
            const paragraph = subtree[0] as ParagraphNode;
            const nodes = subtree.slice(1);
            const lastGhostNode = [...nodes]
              .reverse()
              .find((node) => node.isGhost());
            const startsWithRTL =
              nodes.length == 0
                ? defaultDirection == 'rtl'
                : nodes[0].isTextNode() &&
                    (nodes[0] as TextNode).getChildren() != null
                  ? isRTL(
                      (nodes[0] as TextNode).getChildren()?.slice(0, 1) ?? '',
                      defaultDirection,
                    )
                  : defaultDirection == 'rtl';

            return paragraph.render(
              nodes.length == 0 ? undefined : (
                <>
                  {nodes.map((node) => {
                    if (node == lastGhostNode && SuggestionHint)
                      return (
                        <React.Fragment key={node.getKey()}>
                          {node.render(undefined, acceptSuggestion)}
                          <SuggestionHint
                            direction={startsWithRTL ? 'rtl' : 'ltr'}
                            acceptSuggestion={acceptSuggestion}
                          />
                        </React.Fragment>
                      );
                    return node.render(undefined, acceptSuggestion);
                  })}
                </>
              ),
              undefined,
              startsWithRTL ? 'rtl' : 'ltr',
            );
          })}
        </div>
        {placeholder != undefined ? (
          typeof placeholder == 'string' ? (
            <div
              className={[
                'theodore_placeholder',
                !isEmpty && 'theodore_hiddenPlaceholder',
                placeholderClassName,
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {placeholder}
            </div>
          ) : isEmpty ? (
            placeholder
          ) : null
        ) : null}
      </div>
    );
  },
);

export { Theodore, type Props as TheodoreProps };
