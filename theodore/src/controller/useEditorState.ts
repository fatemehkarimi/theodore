import { useCallback, useRef, useState } from 'react';
import ParagraphNode from '../nodes/paragraphNode/ParagraphNode';
import {
  TEXT_FORMAT_BOLD,
  TEXT_FORMAT_ITALIC,
  TEXT_FORMAT_NONE,
  hasFormat,
} from '../nodes/textNode/format';
import type { TextNode } from '../nodes/textNode/TextNode';
import type { EditorState, EditorStateListener, Tree } from '../types';
import { useHistory } from './history/useHistory';
import { useSelection } from './selection/useSelection';
import {
  ALWAYS_IN_DOM_NODE_INDEX,
  ALWAYS_IN_DOM_NODE_SELECTION,
} from './utils';
import type { EditorSelection } from './selection/types';

const useEditorState = (): EditorState => {
  const nodeIndexRef = useRef<number>(ALWAYS_IN_DOM_NODE_INDEX); // starts at 1 because 1 is a paragraph node that is always in dom
  const listenersRef = useRef(new Set<EditorStateListener>());

  const notifySelectionChange = useCallback((selection: EditorSelection) => {
    for (const listener of [...listenersRef.current]) {
      listener.onSelectionChange?.(selection);
    }
  }, []);

  const notifyTreeChange = useCallback((tree: Tree) => {
    for (const listener of [...listenersRef.current]) {
      listener.onTreeChange?.(tree);
    }
  }, []);

  const subscribe = useCallback((listener: EditorStateListener) => {
    listenersRef.current.add(listener);

    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const selectionHandle = useSelection(
    ALWAYS_IN_DOM_NODE_SELECTION,
    notifySelectionChange,
  );
  const historyHandle = useHistory(selectionHandle.getSelection);
  const [tree, setTree] = useState<Tree>([
    [new ParagraphNode(ALWAYS_IN_DOM_NODE_INDEX)],
  ]);

  const assignNodeIndex = useCallback(() => {
    ++nodeIndexRef.current;
    return nodeIndexRef.current;
  }, []);

  const setTreeAndNotify = useCallback(
    (tree: Tree) => {
      setTree(tree);
      notifyTreeChange(tree);
    },
    [notifyTreeChange],
  );

  const reset = () => {
    historyHandle.history.reset();
    nodeIndexRef.current = ALWAYS_IN_DOM_NODE_INDEX;
    selectionHandle.setSelection(ALWAYS_IN_DOM_NODE_SELECTION);
    setTreeAndNotify([[new ParagraphNode(ALWAYS_IN_DOM_NODE_INDEX)]]);
  };

  return {
    tree,
    setTree: setTreeAndNotify,
    subscribe,
    assignNodeIndex,
    reset,
    historyHandle,
    selectionHandle,
  };
};

const convertTreeToText = (tree: Tree) => {
  return tree
    .map((subTree) => subTree.map((node) => node.getContent()).join(''))
    .join('\n');
};

const escapeMarkdown = (text: string) => text.replace(/[\\*_]/g, '\\$&');

const getMarkdownMarker = (format: number) =>
  (hasFormat(format, TEXT_FORMAT_BOLD) ? '**' : '') +
  (hasFormat(format, TEXT_FORMAT_ITALIC) ? '*' : '');

const convertTextRunToMarkdown = (text: string, format: number) => {
  const marker = getMarkdownMarker(format);
  if (marker == '') return escapeMarkdown(text);

  // emphasis markers must touch non-whitespace characters, so the leading and
  // trailing whitespace is moved outside of them.
  const [, leading, content, trailing] = text.match(
    /^(\s*)([\s\S]*?)(\s*)$/,
  ) as RegExpMatchArray;
  if (content.length == 0) return text;
  return `${leading}${marker}${escapeMarkdown(content)}${marker}${trailing}`;
};

const convertParagraphToMarkdown = (nodes: Tree[number]) => {
  let result = '';
  let runText = '';
  let runFormat = TEXT_FORMAT_NONE;

  const flushRun = () => {
    result += convertTextRunToMarkdown(runText, runFormat);
    runText = '';
    runFormat = TEXT_FORMAT_NONE;
  };

  for (const node of nodes) {
    const content = node.getContent();
    // ghost nodes and empty text nodes have no content
    if (content.length == 0) continue;

    if (node.isTextNode()) {
      const format = (node as TextNode).getFormat();
      if (runText.length > 0 && format != runFormat) flushRun();
      runFormat = format;
      runText += content;
    } else {
      flushRun();
      result += content;
    }
  }
  flushRun();
  return result;
};

// converts the tree to markdown. bold text is wrapped with ** and italic text
// with *. paragraphs are joined with a new line, the same as convertTreeToText.
const convertTreeToMarkdown = (tree: Tree) => {
  return tree
    .map((subTree) => convertParagraphToMarkdown(subTree.slice(1)))
    .join('\n');
};

const isEditorEmpty = (tree: Tree) => {
  return tree.length === 0 || (tree.length === 1 && tree[0].length <= 1);
};

export {
  convertTreeToMarkdown,
  convertTreeToText,
  useEditorState,
  isEditorEmpty,
};
