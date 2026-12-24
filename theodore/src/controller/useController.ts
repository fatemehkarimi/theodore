import {
  useLayoutEffect,
  useRef,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import {
  IS_ANDROID_CHROME,
  IS_FIREFOX,
  IS_WINDOWS,
  isDevelopment,
} from '../environment';
import {
  ARROW_DOWN,
  ARROW_LEFT,
  ARROW_RIGHT,
  ARROW_UP,
  BACKSPACE,
  DELETE,
  END,
  ENTER,
  HOME,
  SPACE,
  TAB,
} from '../keys';
import EmojiNode from '../nodes/emojiNode/EmojiNode';
import { GhostEmojiNode } from '../nodes/ghostEmojiNode/GhostEmojiNode';
import { GhostTextNode } from '../nodes/ghostTextNode/GhostTextNode';
import { Node as EditorNode } from '../nodes/Node';
import ParagraphNode from '../nodes/paragraphNode/ParagraphNode';
import {
  formatTypeToFlag,
  hasFormat,
  toggleFormatFlag,
  type TextFormatType,
} from '../nodes/textNode/format';
import { TextNode } from '../nodes/textNode/TextNode';
import {
  convertDomSelectionToEditorSelection,
  selectRangeInDom,
  setCaretAfter,
  setCaretPosition,
} from '../selection/selection';
import type { EditorSelection } from './selection/types';
import type {
  EditorState,
  Optional,
  RenderEmoji,
  TextNodeDesc,
  Tree,
} from '../types';
import { copyTextToClipboard, getTextFromDomSelection } from '../utils';
import {
  COMMAND_INSERT_UNEDITABLE_NODE,
  COMMAND_INSERT_PARAGRAPH,
  COMMAND_INSERT_PARAGRAPH_AFTER,
  COMMAND_INSERT_TEXT,
  COMMAND_REMOVE_NODE,
  COMMAND_REPLACE_PARAGRAPH,
  COMMAND_REPLACE_TEXT,
} from './commands';
import { HistoryCommand } from './history/types';
import {
  areNodeSelectionEqual,
  areSelectionsEqual,
  isEditorSelectionCollapsed,
} from './selection/utils';
import {
  ALWAYS_IN_DOM_NODE_INDEX,
  ALWAYS_IN_DOM_NODE_SELECTION,
  applyFormatToSelection,
  breakAndReplaceTextNode,
  cloneTree,
  findGhostNodes,
  findNode,
  findNodeAfter,
  findNodeBefore,
  findSelectedNodeToInsertText,
  getDomNodeByNodeIndex,
  getCaretFormat,
  getFirstEmoji,
  getNextNode,
  getNodeIndexInTree,
  getParagraphIndexInTree,
  getSelectionAfterNodeRemove,
  getTextDeletionRange,
  insertNodesInBetween,
  isElementInView,
  isEmoji,
  isSelectionAnchorSameAsFocus,
  keepCaretBeforeSuggestionHint,
  reconcileTextNodeContentFromContentEditable,
  removeNodeFromTree,
  segmentText,
  updateTextNodeInTree,
} from './utils';

const useController = (
  inputRef: MutableRefObject<HTMLDivElement | null>,
  updateEditorKey: Dispatch<SetStateAction<number>>,
  editorState: EditorState,
  renderEmoji?: RenderEmoji,
) => {
  const { selectionHandle, historyHandle, assignNodeIndex, tree, setTree } =
    editorState;
  const { getSelection, setSelection } = selectionHandle;
  const { history } = historyHandle;
  const shouldRenderEmojis = renderEmoji != undefined;
  // format toggled while the selection is collapsed. it is applied to the next
  // typed text and is valid only while the selection does not change.
  const pendingFormatRef = useRef<{
    format: number;
    selection: EditorSelection;
  } | null>(null);

  const handleKeyDown: React.KeyboardEventHandler = (event) => {
    const key = event.key;
    let delegateHandleToBrowser = false;

    keepCaretBeforeSuggestionHint(event, inputRef);
    if (event.defaultPrevented) return;

    if (
      (event.metaKey || event.ctrlKey) &&
      event.code === 'KeyZ' &&
      !event.shiftKey
    ) {
      event.preventDefault();
      undo();
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.code === 'KeyX') {
      return;
    }

    if (
      (event.ctrlKey || event.metaKey) &&
      (event.code === 'KeyB' || event.code === 'KeyI')
    ) {
      event.preventDefault();
      formatText(event.code === 'KeyB' ? 'bold' : 'italic');
      return;
    }

    if (event.ctrlKey && event.code === 'KeyU') {
      event.preventDefault();
      return;
    }

    if (
      [ARROW_UP, ARROW_DOWN, ARROW_LEFT, ARROW_RIGHT, HOME, END].includes(key)
    ) {
      delegateHandleToBrowser = true;
    } else if (key == ENTER) insertNewParagraph();
    else if (key == BACKSPACE || key == DELETE) {
      handleDelete(key);
    } else if (key == SPACE) handleInsertTextFromKeyboard(key);
    else if (key == TAB) handleInsertTextFromKeyboard('\t');
    else delegateHandleToBrowser = true;

    if (!delegateHandleToBrowser) event.preventDefault();
  };

  const undo = () => {
    pendingFormatRef.current = null;
    const newTree = handleUndo();
    setTree(newTree);
  };

  const handleUndo = () => {
    if (tree == null) tree;
    let transactionId = undefined;
    let newTree = tree;
    do {
      const prevState = history.pop();
      if (prevState == null) return newTree;
      if (transactionId == undefined) transactionId = prevState.transactionId;
      newTree = getTreeAfterUndo(newTree, prevState);

      if (prevState.selection != null)
        setSelection(
          prevState.selection?.startSelection,
          prevState.selection?.endSelection,
        );
    } while (transactionId == history.top()?.transactionId);
    return newTree;
  };

  const getTreeAfterUndo = (tree: Tree, prevState: HistoryCommand) => {
    if (tree.length <= 1 && tree[0]?.[0]?.getIndex() == 0) return tree;

    const clonedTree = cloneTree(tree);

    if (prevState.command == COMMAND_REMOVE_NODE) {
      const newTree = insertNodesInBetween(
        clonedTree,
        prevState.prevState as (EditorNode | EditorNode[])[],
        prevState.prevNodeIndexInTree,
        prevState.nextNodeIndexInTree,
      );
      return [...newTree];
    }

    if (prevState.command == COMMAND_INSERT_PARAGRAPH_AFTER) {
      if (prevState.prevState == null) return clonedTree;
      if (prevState.prevNodeIndexInTree == undefined)
        return [prevState.prevState as EditorNode[], ...clonedTree];
      const basePIdx = getParagraphIndexInTree(
        clonedTree,
        prevState.prevNodeIndexInTree,
      );

      const newTree = clonedTree.slice(0, basePIdx + 1);
      newTree.push(prevState.prevState as EditorNode[]);
      newTree.push(...clonedTree.slice(basePIdx + 1));
      return newTree;
    }

    const newTree: Tree = [];
    for (const subTree of clonedTree) {
      const pNode = subTree[0];
      if (
        pNode.getIndex() == prevState.nodeIndex &&
        prevState.command == COMMAND_REPLACE_PARAGRAPH
      ) {
        if (prevState.prevState != null) {
          const prevNodes = prevState.prevState as EditorNode[];
          newTree.push(prevNodes);
          continue;
        }
      }
      if (
        pNode.getIndex() == prevState.nodeIndex &&
        prevState.command == COMMAND_INSERT_PARAGRAPH
      ) {
        const tail = subTree.slice(1);
        if (newTree.length > 0) {
          const prev = newTree[newTree.length - 1];
          newTree[newTree.length - 1] = [...prev, ...tail];
        } else if (tail.length > 0) {
          newTree.push(tail);
        }
        continue;
      }

      const mapped = subTree
        .map((node) => {
          if (node.getIndex() == prevState.nodeIndex) {
            if (prevState.command == COMMAND_INSERT_TEXT) {
              if (prevState.prevState != null && node.isTextNode()) {
                const textNode = node as TextNode;
                textNode.setChild(prevState.prevState as string);
                return node;
              } else return null;
            } else if (prevState.command == COMMAND_REPLACE_TEXT) {
              if (prevState.prevState != null) {
                const newNode = TextNode.fromDescriptor(
                  prevState.prevState as TextNodeDesc,
                );
                // we keep the original node because it may be in the
                // history of other commands
                const newText = newNode.getChildren();
                if (newText != null) (node as TextNode).setChild(newText);
                (node as TextNode).setFormat(newNode.getFormat());
                return node;
              } else return null;
            } else return null;
          } else return node;
        })
        .filter((node) => node != null);
      if (mapped.length > 0) newTree.push(mapped);
    }
    return newTree;
  };

  const handleCut = () => {
    if (!IS_FIREFOX) {
      // firefox itself copies the text to the clipboard
      const text = getTextFromDomSelection();
      if (text) copyTextToClipboard(text);
    }
    const newTree = removeNodesInSelection(true);
    history.commit();
    setTree(newTree);
  };

  const handleOnBeforeInput = (event: InputEvent) => {
    let shouldLetBrowserHandleEvent = false;
    if (
      event.inputType == 'insertText' ||
      event.inputType == 'insertFromComposition'
    ) {
      const data = (event as any)?.data as string | null | undefined;
      if (data) {
        if (shouldRenderEmojis && isEmoji(data)) {
          if (!IS_WINDOWS) {
            const emoji = getFirstEmoji(data); // on chrome android, the data is very buggy when insert ♥️ in the middle of string
            if (emoji != null) insertEmoji(emoji);
          }
        } else {
          handleInsertTextFromKeyboard(data);
        }
      }
    } else if (event.inputType == 'insertCompositionText') {
      // on android, this event triggers when you type a word at the very begining
      // and the spell is false(for example when you type خوس instead of خوش at the
      // begining of sentence); hence browser triggers spellcheck and it is not
      // cancelable. so we should let the browser do its work. this is the same
      // for deleteContentBackward.
      const newText = event.data;
      const selection = getSelection();

      if (isEditorSelectionCollapsed(selection)) {
        const nodeIdx = selection?.startSelection.nodeIndex;
        const node = findNode(tree, nodeIdx);

        // on windows, when you insert an emoji from windows emoji picker
        // (appears by pressing win+.), it triggers two onbeforeinput event;
        // first is with inputType insertCompositionText that we cannot cancel,
        // the second which is with inputType insertText which we cancel to
        // prevent inserting two emojis.
        if (
          newText != undefined &&
          !isEmoji(newText) &&
          node &&
          node.isTextNode()
        ) {
          // The browser fills the DOM here; onInput reconciles it into a cloned tree.
        }
      }
    } else if (event.inputType == 'formatBold') {
      formatText('bold');
    } else if (event.inputType == 'formatItalic') {
      formatText('italic');
    } else if (event.inputType == 'insertReplacementText') {
      // suggest autocorrect
      handleInsertReplacementText(event);
    } else if (event.inputType == 'deleteContentBackward') {
      const selection = getSelection();
      const endSelectedNode =
        selection?.endSelection.nodeIndex != undefined
          ? getNodeInTreeByIndex(selection.endSelection.nodeIndex)
          : undefined;
      const hasSelectedAllTextInNode =
        selection != null &&
        endSelectedNode?.isTextNode() &&
        selection.startSelection.offset == 0 &&
        selection.endSelection.offset == endSelectedNode?.getChildLength();

      const shouldLetBrowserHandleDelete =
        IS_ANDROID_CHROME &&
        isSelectionAnchorSameAsFocus() &&
        !hasSelectedAllTextInNode;

      shouldLetBrowserHandleEvent = shouldLetBrowserHandleDelete;
      if (!shouldLetBrowserHandleDelete) handleDelete(BACKSPACE);
    }

    if (!shouldLetBrowserHandleEvent) {
      event.preventDefault();
    }
  };

  const handleInsertReplacementText = (event: InputEvent) => {
    event.preventDefault();

    const domSelection = window.getSelection();
    if (!domSelection || domSelection.rangeCount === 0) return;

    const range = domSelection.getRangeAt(0).cloneRange();
    const target =
      range.startContainer.nodeType === 3
        ? range.startContainer.parentElement
        : range.startContainer;

    if (!target || !(target instanceof HTMLSpanElement)) {
      return;
    }

    const nodeIndexAttr = target.getAttribute('data-node-index');
    const nodeIndex = nodeIndexAttr != null ? Number(nodeIndexAttr) : null;

    if (nodeIndex == null) {
      return;
    }

    const text = event.dataTransfer?.getData('text/plain');
    const ranges = event.getTargetRanges();
    if (ranges.length > 0 && text != undefined) {
      const range = ranges[0];
      const { startOffset, endOffset } = range;
      const [newTree, node] = updateTextNodeInTree(
        tree,
        nodeIndex,
        (textNode) => textNode.replaceText(text, startOffset, endOffset),
      );
      if (node != null) {
        setTree(newTree);
        setSelection({ nodeIndex, offset: startOffset + text.length });
      }
    }
  };

  const handleOnInput = (event: Event) => {
    event.preventDefault();
    const { inputType } = event as InputEvent;
    if (inputType == 'insertCompositionText') {
      const newText = (event as InputEvent).data;
      const selection = getSelection();

      if (IS_WINDOWS && newText && shouldRenderEmojis && isEmoji(newText)) {
        const emojiNode = new EmojiNode(
          assignNodeIndex(),
          newText,
          renderEmoji,
        );
        insertUneditableNodesInSelection([emojiNode]);
        forceRemountEditor();
      } else if (newText && isEditorSelectionCollapsed(selection)) {
        const [newTree, node] = updateTextNodeInTree(
          tree,
          selection?.startSelection.nodeIndex,
          (textNode) => textNode.setChild(newText),
        );
        if (node != null) {
          setTree(newTree);
          setSelection({
            nodeIndex: node.getIndex(),
            offset: node.getChildLength(),
          });

          // if I remove force remove forceRemountEditor, then the text is not
          // getting updated when user writes more character after corrected word.
          // for example, if user writes مشافرت & editor converts it to مسافرت,
          // then this happens fine but the rest of the input is not shown in
          // dom.
          forceRemountEditor();
        }
      }

      return;
    }
    if (inputType != 'deleteContentBackward') return;
    /* deleteContentBackward is used for autocorrect on android devices */
    const target = event.currentTarget as HTMLDivElement;
    const domSelection = document.getSelection();
    const domRange =
      domSelection != null && domSelection.rangeCount > 0
        ? domSelection.getRangeAt(0)
        : null;
    const browserSelectionAfterDelete =
      domRange?.collapsed && target.contains(domRange.commonAncestorContainer)
        ? convertDomSelectionToEditorSelection(
            domRange.startContainer,
            domRange.startOffset,
          )
        : null;
    const [renderedTree, doesEditorRemovedAnyNode] =
      reconcileTextNodeContentFromContentEditable(target, tree);
    if (renderedTree == null) return;
    const selection = getSelection();
    if (isEditorSelectionCollapsed(selection)) {
      const selectedNodeIndex = selection?.startSelection.nodeIndex;
      if (selectedNodeIndex != null) {
        const [pIdx, idx] = getNodeIndexInTree(tree, selectedNodeIndex);

        if (renderedTree[pIdx].length != tree[pIdx].length) {
          // selected node might have been removed
          setSelection(getSelectionAfterNodeRemove(tree, selectedNodeIndex));
        } else {
          const node = renderedTree[pIdx][idx];
          if (node && node.isTextNode()) {
            setSelection({
              nodeIndex: selectedNodeIndex,
              offset:
                browserSelectionAfterDelete?.nodeIndex == selectedNodeIndex
                  ? browserSelectionAfterDelete.offset
                  : node.getChildLength(),
            });
          }
        }
      }
    }

    if (doesEditorRemovedAnyNode) forceRemountEditor();
    setTree(renderedTree);
  };

  const getValidPendingFormat = () => {
    const pendingFormat = pendingFormatRef.current;
    if (
      pendingFormat == null ||
      !areSelectionsEqual(pendingFormat.selection, getSelection())
    ) {
      pendingFormatRef.current = null;
      return null;
    }
    return pendingFormat.format;
  };

  const handleInsertTextFromKeyboard = (text: string) => {
    const pendingFormat = getValidPendingFormat();
    pendingFormatRef.current = null;
    const newTree = removeNodesInSelection();
    const node = findSelectedNodeToInsertText(
      newTree,
      getSelection()?.startSelection.nodeIndex,
    );

    if (
      pendingFormat != null &&
      node != null &&
      node.isTextNode() &&
      (node as TextNode).getFormat() != pendingFormat
    ) {
      insertFormattedTextInTextNode(
        newTree,
        node as TextNode,
        text,
        pendingFormat,
      );
      return;
    }

    if (node == null || node.getType() != 'text') {
      const textNode = new TextNode(assignNodeIndex());
      textNode.setChild(text);
      if (pendingFormat != null) textNode.setFormat(pendingFormat);
      const selection = getSelection();

      const [subtreeIdx, nodeIdxInTree] = getNodeIndexInTree(
        newTree,
        node?.getIndex(),
      );
      const finalTree = [...newTree];
      if (subtreeIdx == -1 || selection == null) {
        const newSubTree = [
          finalTree[0][0],
          textNode,
          ...finalTree[0].slice(1),
        ];
        finalTree[0] = newSubTree;
        return finalTree;
      }

      const subtree = finalTree[subtreeIdx];
      const newsubTree = [
        ...subtree.slice(0, nodeIdxInTree + 1),
        textNode,
        ...subtree.slice(nodeIdxInTree + 1),
      ];
      finalTree[subtreeIdx] = newsubTree;
      setTree(finalTree);

      history.pushAndCommit([
        {
          command: COMMAND_INSERT_TEXT,
          nodeIndex: textNode.getIndex(),
          prevState: null,
        },
      ]);
      setSelection({
        nodeIndex: textNode.getIndex(),
        offset: textNode.getChildLength(),
      });
    } else if (node.getType() == 'text') {
      const textNode = node as TextNode;
      const prevText = textNode.getChildren();
      // selection should be always collapsed when it wants to insert the new node
      const selectedNode = getSelection()?.startSelection.nodeIndex;
      if (selectedNode == null) {
        if (isDevelopment)
          throw new Error('selectedNode cannot be null when inserting text');
        else return;
      }
      const offset = getSelection()?.startSelection.offset ?? 0;
      textNode.insertText(text, offset);
      const subTreeIdx = getParagraphIndexInTree(newTree, selectedNode);

      const finalTree = [...newTree];
      finalTree[subTreeIdx] = [...newTree[subTreeIdx]];
      setTree(finalTree);

      history.pushAndCommit([
        {
          command: COMMAND_INSERT_TEXT,
          nodeIndex: textNode.getIndex(),
          prevState: prevText,
        },
      ]);
      setSelection({
        nodeIndex: textNode.getIndex(),
        offset: offset + text.length,
      });
    }
  };

  // inserts text with a format different from the format of the text node at
  // the caret, by adding a new text node (and splitting the current one when
  // the caret is in the middle of it).
  const insertFormattedTextInTextNode = (
    tree: Tree,
    textNode: TextNode,
    text: string,
    format: number,
  ) => {
    const offset = getSelection()?.startSelection.offset ?? 0;
    const prevText = textNode.getChildren() ?? '';
    const newTextNode = new TextNode(assignNodeIndex());
    newTextNode.setChild(text);
    newTextNode.setFormat(format);

    const historyItems: Optional<
      Omit<HistoryCommand, 'transactionId'>,
      'selection'
    >[] = [];
    let newTree = tree;

    if (offset > 0 && offset < prevText.length) {
      const [updatedTree, beforeTextNode, afterTextNode] =
        breakAndReplaceTextNode(tree, textNode, offset, assignNodeIndex);
      newTree = insertNodesInBetween(
        updatedTree,
        [newTextNode],
        beforeTextNode.getIndex(),
        afterTextNode.getIndex(),
      );
      historyItems.push(
        {
          command: COMMAND_INSERT_TEXT,
          nodeIndex: afterTextNode.getIndex(),
          prevState: null,
        },
        {
          command: COMMAND_INSERT_TEXT,
          nodeIndex: beforeTextNode.getIndex(),
          prevState: prevText,
        },
      );
    } else {
      const [pIdx, nodeIdx] = getNodeIndexInTree(tree, textNode.getIndex());
      if (pIdx == -1) return;
      const insertIdx = offset == 0 ? nodeIdx : nodeIdx + 1;
      newTree = [...tree];
      newTree[pIdx] = [
        ...tree[pIdx].slice(0, insertIdx),
        newTextNode,
        ...tree[pIdx].slice(insertIdx),
      ];
    }

    historyItems.push({
      command: COMMAND_INSERT_TEXT,
      nodeIndex: newTextNode.getIndex(),
      prevState: null,
    });
    history.pushAndCommit(historyItems);
    setTree(newTree);
    setSelection({
      nodeIndex: newTextNode.getIndex(),
      offset: newTextNode.getChildLength(),
    });
  };

  const formatText = (type: TextFormatType) => {
    const flag = formatTypeToFlag(type);
    // selectionchange is dispatched asynchronously, so a shortcut pressed right
    // after changing the selection (e.g. shift+arrow, then ctrl+b) can arrive
    // before the editor selection is updated. sync it with the dom first.
    handleInputSelectionChange();
    const selection = getSelection();
    if (selection == null) return;

    if (isEditorSelectionCollapsed(selection)) {
      const currentFormat =
        getValidPendingFormat() ?? getCaretFormat(tree, selection);
      pendingFormatRef.current = {
        format: toggleFormatFlag(
          currentFormat,
          flag,
          !hasFormat(currentFormat, flag),
        ),
        selection,
      };
      return;
    }

    pendingFormatRef.current = null;
    let sourceTree = cloneTree(tree);
    sourceTree = removeSuggestionFromTree(sourceTree, true);
    const result = applyFormatToSelection(
      sourceTree,
      getSelection(),
      flag,
      assignNodeIndex,
    );

    if (result == null) {
      // the suggestion and its history are already removed, so the tree
      // should be updated too.
      if (findGhostNodes(tree).length > 0) setTree(sourceTree);
      return;
    }

    history.pushAndCommit(result.historyItems);
    setTree(result.tree);
    setSelection(result.startSelection, result.endSelection);
    inputRef.current?.focus();
  };

  const handleDelete = (key: typeof BACKSPACE | typeof DELETE) => {
    const selection = getSelection();
    if (selection == null) return;
    let newTree = removeNodesInSelection(true);

    const isCollapsed = isEditorSelectionCollapsed(selection);
    if (!isCollapsed) {
      setTree(newTree);
      history.commit();
      return;
    }

    const selectedNodes = getEditorSelectedNode();
    if (selectedNodes == null) return;
    const selectedStartNode = selectedNodes.startNode;
    if (selectedStartNode == null) return;
    const startNode = findNode(newTree, selectedStartNode.getIndex());
    if (startNode == null) return;
    const isBackward = key == BACKSPACE;

    // handling backspace
    if (startNode.isTextNode()) {
      const startTextNode = startNode as TextNode;

      // if selection is at the begining or end of text node
      if (
        (isBackward && selection.startSelection.offset == 0) ||
        (!isBackward &&
          startTextNode.getChildLength() == selection.startSelection.offset)
      ) {
        removeCharOrNode(newTree, isBackward, startNode);
        history.commit();
        return;
      }
      const text = startTextNode.getChildren() ?? '';
      const [deletionStart, deletionEnd] = getTextDeletionRange(
        text,
        selection.startSelection.offset,
        isBackward,
      );
      const remainingText =
        text.slice(0, deletionStart) + text.slice(deletionEnd);

      if (remainingText.length > 0) {
        history.pushAndCommit([
          {
            command: COMMAND_REPLACE_TEXT,
            nodeIndex: startTextNode.getIndex(),
            prevState: startTextNode.toDescriptor(),
          },
        ]);

        startTextNode.setChild(remainingText);
        setTree(makeTreeNonEmpty(newTree));
        setSelection({
          nodeIndex: startTextNode.getIndex(),
          offset: deletionStart,
        });
      } else {
        const nodeBefore = findNodeBefore(newTree, startTextNode.getIndex());
        const nodeAfter = findNodeAfter(newTree, startTextNode.getIndex());
        const treeBeforeRemove = newTree;
        newTree = removeNodeFromTree(newTree, startTextNode.getIndex());
        setTree(makeTreeNonEmpty(newTree));
        history.pushAndCommit([
          {
            command: COMMAND_REMOVE_NODE,
            nodeIndex: -1,
            prevState: [startTextNode],
            prevNodeIndexInTree: nodeBefore?.getIndex(),
            nextNodeIndexInTree: nodeAfter?.getIndex(),
          },
        ]);

        setSelection(
          getSelectionAfterNodeRemove(
            treeBeforeRemove,
            startTextNode.getIndex(),
          ),
        );
      }
    } else if (startNode.getType() == 'emoji') {
      const nodeBefore = findNodeBefore(newTree, startNode.getIndex());
      const nodeAfter = findNodeAfter(newTree, startNode.getIndex());
      if (isBackward) {
        const treeBeforeRemove = newTree;
        newTree = removeNodeFromTree(newTree, startNode.getIndex());
        setTree(makeTreeNonEmpty(newTree));
        history.pushAndCommit([
          {
            command: COMMAND_REMOVE_NODE,
            nodeIndex: -1,
            prevState: [startNode],
            prevNodeIndexInTree: nodeBefore?.getIndex(),
            nextNodeIndexInTree: nodeAfter?.getIndex(),
          },
        ]);

        setSelection(
          getSelectionAfterNodeRemove(treeBeforeRemove, startNode.getIndex()),
        );
      } else {
        removeCharOrNode(newTree, false, startNode);
        history.commit();
      }
    } else if (startNode.getType() == 'paragraph') {
      if (isBackward) {
        newTree = concatParagraph(newTree, startNode.getIndex(), isBackward);
        setTree(makeTreeNonEmpty(newTree));
        history.commit();
      } else {
        removeCharOrNode(newTree, isBackward, startNode);
        history.commit();
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    const plainText = e.clipboardData.getData('text/plain');
    handleInsertPlainText(plainText);
  };

  const clearAndSetContent = (plainText: string) => {
    const tree = editorState.tree;
    const firstNode = tree[0][0];
    history.push([
      {
        command: COMMAND_REMOVE_NODE,
        nodeIndex: -1,
        prevState: [...tree[0].slice(1), ...tree.slice(1)],
        prevNodeIndexInTree: ALWAYS_IN_DOM_NODE_INDEX,
        nextNodeIndexInTree: undefined,
      },
    ]);

    let newTree = [[firstNode]];
    if (plainText == '') {
      setTree(newTree);
      setSelection(ALWAYS_IN_DOM_NODE_SELECTION);
      return;
    }

    const nodes = convertTextToNodes(plainText, false);
    newTree = insertNodesInBetween(
      newTree,
      nodes,
      ALWAYS_IN_DOM_NODE_INDEX,
      undefined,
    );

    setTree(newTree);
    const lastInsertedNode =
      newTree[newTree.length - 1][newTree[newTree.length - 1].length - 1];

    setSelection({
      nodeIndex: lastInsertedNode.getIndex(),
      offset: lastInsertedNode.isTextNode()
        ? lastInsertedNode.getChildLength()
        : 0,
    });
  };

  const handleInsertPlainText = (plainText: string) => {
    // plain text may contain emoji and paragraph
    let newTree = removeNodesInSelection();
    let nodes = convertTextToNodes(plainText, false);
    let flatNodes = nodes.flat();

    if (flatNodes.length == 0) return;

    let selection = getSelection();
    if (selection == null) return;

    const prevNodeIdx = selection.startSelection.nodeIndex;
    const prevNode = findNode(newTree, prevNodeIdx);
    if (
      prevNode &&
      prevNode.isTextNode() &&
      !Array.isArray(nodes[0]) &&
      nodes[0].isTextNode()
    ) {
      const textNode = nodes[0] as TextNode;
      const textToInsert = textNode.getChildren();
      const prevNodeText = prevNode.getChildren();
      if (textToInsert != null) {
        (prevNode as TextNode).insertText(
          textToInsert,
          selection.startSelection.offset,
        );
      }

      history.push([
        {
          command: COMMAND_INSERT_TEXT,
          nodeIndex: prevNodeIdx,
          prevState: prevNodeText,
        },
      ]);

      nodes = nodes.slice(1);
      flatNodes = flatNodes.slice(1);

      setSelection({
        nodeIndex: prevNodeIdx,
        offset: selection.startSelection.offset + (textToInsert?.length ?? 0),
      });

      if (nodes.length == 0) {
        setTree([...newTree]);
        history.commit();
        return;
      }
    }

    selection = getSelection();
    if (selection == null) return;
    let nextNode = findNodeAfter(newTree, prevNodeIdx);
    if (
      prevNode?.isTextNode() &&
      selection.startSelection.offset > 0 &&
      selection.startSelection.offset < (prevNode.getChildren()?.length ?? 0)
    ) {
      const textNode = prevNode as TextNode;
      const text = textNode.getChildren();
      const [updatedTree, beforeTextNode, afterTextNode] =
        breakAndReplaceTextNode(
          newTree,
          textNode,
          selection.startSelection.offset,
          assignNodeIndex,
        );

      history.push([
        {
          command: COMMAND_INSERT_TEXT,
          nodeIndex: afterTextNode.getIndex(),
          prevState: null,
        },
        {
          command: COMMAND_INSERT_TEXT,
          nodeIndex: beforeTextNode.getIndex(),
          prevState: text,
        },
      ]);

      newTree = updatedTree;
      nextNode = afterTextNode;
    }

    newTree = insertNodesInBetween(
      newTree,
      nodes,
      prevNodeIdx,
      nextNode?.getIndex(),
    );

    const historyItems = [];
    for (const n of flatNodes)
      if (n.isTextNode()) {
        historyItems.push({
          command: COMMAND_INSERT_TEXT,
          nodeIndex: n.getIndex(),
          prevState: null,
        });
      } else if (n.getType() == 'emoji') {
        historyItems.push({
          command: COMMAND_INSERT_UNEDITABLE_NODE,
          nodeIndex: n.getIndex(),
          prevState: null,
        });
      } else if (n.getType() == 'paragraph') {
        historyItems.push({
          command: COMMAND_INSERT_PARAGRAPH,
          nodeIndex: n.getIndex(),
          prevState: null,
        });
      }

    if (historyItems.length > 0) history.pushAndCommit(historyItems);
    const lastInsertedNode = flatNodes[flatNodes.length - 1];
    setSelection({
      nodeIndex: lastInsertedNode.getIndex(),
      offset: lastInsertedNode.isTextNode()
        ? lastInsertedNode.getChildLength()
        : 0,
    });
    setTree(newTree);
  };

  const convertTextToNodes = (
    text: string,
    isSuggestion: boolean,
  ): (EditorNode | EditorNode[])[] => {
    const segmentedText = segmentText(text);
    const result: (EditorNode | EditorNode[])[] = [];
    for (const segment of segmentedText) {
      const lastNode = result[result.length - 1];
      if (shouldRenderEmojis && isEmoji(segment)) {
        const emojiNode = isSuggestion
          ? new GhostEmojiNode(assignNodeIndex(), segment, renderEmoji)
          : new EmojiNode(assignNodeIndex(), segment, renderEmoji);

        if (lastNode == undefined || !Array.isArray(lastNode))
          result.push(emojiNode);
        else lastNode.push(emojiNode);
      } else if (segment == '\n') {
        const paragraphNode = new ParagraphNode(assignNodeIndex());
        result.push([paragraphNode]);
      } else {
        let baseNode = undefined;
        let baseArray = result;

        if (Array.isArray(lastNode)) {
          baseNode = lastNode[lastNode.length - 1];
          baseArray = lastNode;
        } else baseNode = lastNode;

        if (
          baseNode == undefined ||
          (!isSuggestion && !baseNode.isTextNode()) ||
          baseNode.getType() != 'ghostText'
        ) {
          let textOrghostTextNode: TextNode | GhostTextNode;
          if (isSuggestion)
            textOrghostTextNode = new GhostTextNode(assignNodeIndex(), segment);
          else {
            const textNode = new TextNode(assignNodeIndex());
            textNode.setChild(segment);
            textOrghostTextNode = textNode;
          }
          baseArray.push(textOrghostTextNode);
        } else {
          if (isSuggestion) {
            (baseNode as GhostTextNode).appendText(segment);
          } else {
            const currentText = (baseNode as TextNode).getChildren();
            (baseNode as TextNode).setChild(currentText + segment);
          }
        }
      }
    }
    return result;
  };

  const removeCharOrNode = (
    _newTree: Tree,
    isBackward: boolean,
    startNode: EditorNode,
  ) => {
    let newTree = [..._newTree];
    const targetNode = isBackward
      ? findNodeBefore(newTree, startNode.getIndex())
      : findNodeAfter(newTree, startNode.getIndex());
    if (targetNode) {
      if (targetNode.isTextNode() && targetNode.getChildLength() > 1) {
        const textNode = targetNode as TextNode;
        const text = textNode.getChildren() ?? '';
        const remainingText = isBackward
          ? text.slice(0, text.length - 1)
          : text.slice(1);

        if (remainingText.length == 0 && isDevelopment)
          throw new Error(
            'remaining text length is empty and node should be removed from the tree',
          );
        history.push([
          {
            command: COMMAND_REPLACE_TEXT,
            nodeIndex: textNode.getIndex(),
            prevState: textNode.toDescriptor(),
          },
        ]);
        textNode.setChild(remainingText);
        setTree(makeTreeNonEmpty(newTree));

        if (isBackward)
          setSelection({
            nodeIndex: textNode.getIndex(),
            offset: remainingText.length,
          });
      } else if (targetNode.getType() == 'paragraph') {
        const [pIdx] = getNodeIndexInTree(newTree, startNode.getIndex());
        const paragraphNode = newTree[pIdx][0];
        newTree = concatParagraph(
          newTree,
          paragraphNode.getIndex(),
          isBackward,
        );
        history.commit();
        setTree(makeTreeNonEmpty(newTree));
      } else {
        const beforeTargetNode = findNodeBefore(newTree, targetNode.getIndex());
        const afterTargetNode = findNodeAfter(newTree, targetNode.getIndex());
        newTree = removeNodeFromTree(newTree, targetNode.getIndex());
        setTree(makeTreeNonEmpty(newTree));
        history.push([
          {
            command: COMMAND_REMOVE_NODE,
            nodeIndex: -1,
            prevState: [targetNode],
            prevNodeIndexInTree: beforeTargetNode?.getIndex(),
            nextNodeIndexInTree: afterTargetNode?.getIndex(),
          },
        ]);
      }
    }
  };

  const concatParagraph = (
    tree: Tree,
    pNodeIdx: number,
    isBackward: boolean,
  ) => {
    const [idx] = getNodeIndexInTree(tree, pNodeIdx);
    if (idx == 0 && isBackward) return [...tree];
    if (idx == tree.length - 1 && !isBackward) return [...tree];

    const selectedNode = isBackward
      ? findNodeBefore(tree, pNodeIdx)
      : findNodeAfter(tree, pNodeIdx);

    const offset = isBackward ? -1 : 0;
    const newTree = tree.slice(0, idx + offset);
    const secondParagraphClone = [...tree[idx + offset + 1]];
    const secondParagraphNodes = tree[idx + offset + 1].slice(1);
    const firstParagaphClone = [...tree[idx + offset]];
    const newParagraph = tree[idx + offset].concat(secondParagraphNodes);
    newTree.push(newParagraph);
    newTree.push(...tree.slice(idx + offset + 2));

    const nodeBefore = findNodeBefore(tree, secondParagraphClone[0].getIndex());
    const pBeforeIdx = nodeBefore
      ? getParagraphIndexInTree(tree, nodeBefore?.getIndex())
      : undefined;
    const pBeforeNode = pBeforeIdx != undefined ? tree[pBeforeIdx][0] : null;

    history.push([
      {
        command: COMMAND_INSERT_PARAGRAPH_AFTER,
        nodeIndex: -1,
        prevState: secondParagraphClone,
        prevNodeIndexInTree: pBeforeNode ? pBeforeNode.getIndex() : undefined,
      },
    ]);

    history.push([
      {
        command: COMMAND_REPLACE_PARAGRAPH,
        nodeIndex: firstParagaphClone[0].getIndex(),
        prevState: firstParagaphClone,
      },
    ]);

    if (isBackward && selectedNode) {
      setSelection({
        nodeIndex: selectedNode.getIndex(),
        offset: selectedNode.isTextNode() ? selectedNode.getChildLength() : 0,
      });
    }
    return newTree;
  };

  const removeNodesInSelection = (shouldRemoveEmptyTextNodes?: boolean) => {
    let sourceTree: Tree = cloneTree(tree);
    sourceTree = removeSuggestionFromTree(sourceTree, true);

    const selection = getSelection();
    const selectedNodes = getEditorSelectedNode();
    const isSelectionCollapsed = isEditorSelectionCollapsed(selection);
    const newTree: EditorNode[][] = isSelectionCollapsed ? sourceTree : [];

    if (isSelectionCollapsed) return newTree;
    if (selection == null || selectedNodes == null) return newTree;

    const startNode =
      selectedNodes.startNode != null
        ? (findNode(sourceTree, selectedNodes.startNode.getIndex()) ?? null)
        : null;
    const endNode =
      selectedNodes.endNode != null
        ? (findNode(sourceTree, selectedNodes.endNode.getIndex()) ?? null)
        : null;
    const { startSelection, endSelection } = selection;

    const [startPIdx, startIdx] = getNodeIndexInTree(
      sourceTree,
      startNode?.getIndex(),
    );
    const [endPIdx, endIdx] = getNodeIndexInTree(
      sourceTree,
      endNode?.getIndex(),
    );

    if (startPIdx == endPIdx) {
      if (startIdx == endIdx) {
        if (startNode?.isTextNode()) {
          const textNode = startNode as TextNode;
          const text = textNode.getChildren() ?? '';
          const remainingText =
            text.slice(0, startSelection.offset) +
            text.slice(endSelection.offset);

          const textNodeDescriptor = textNode.toDescriptor();
          if (shouldRemoveEmptyTextNodes && remainingText.length == 0) {
            newTree.push(
              ...removeNodeFromTree(sourceTree, textNode.getIndex()),
            );
            history.push([
              {
                command: COMMAND_REMOVE_NODE,
                nodeIndex: textNode.getIndex(),
                prevState: [textNode],
                prevNodeIndexInTree: findNodeBefore(
                  sourceTree,
                  textNode.getIndex(),
                )?.getIndex(),
                nextNodeIndexInTree: findNodeAfter(
                  sourceTree,
                  textNode.getIndex(),
                )?.getIndex(),
              },
            ]);
            setSelection(
              getSelectionAfterNodeRemove(sourceTree, textNode.getIndex()),
            );
          } else {
            textNode.setChild(remainingText);
            newTree.push(...sourceTree);

            history.push([
              {
                command: COMMAND_REPLACE_TEXT,
                nodeIndex: textNode.getIndex(),
                prevState: textNodeDescriptor,
              },
            ]);
            setSelection({
              nodeIndex: textNode.getIndex(),
              offset: startSelection.offset,
            });
          }
        } else {
          if (isDevelopment)
            throw new Error(
              'impossible case and start end indices are equal only when selected node is text node or selection is collapsed.',
            );
        }

        return makeTreeNonEmpty(newTree);
      }

      newTree.push(...sourceTree.slice(0, startPIdx));
      const newStartP = [...sourceTree[startPIdx].slice(0, startIdx)];
      const deletedNodes: EditorNode[] = [];

      if (startNode) {
        if (!startNode.isTextNode()) newStartP.push(startNode);
        else {
          const textNode = startNode as TextNode;
          const currentText = textNode.getChildren() ?? '';
          const remainingText = currentText.slice(
            0,
            selection.startSelection.offset,
          );
          if (shouldRemoveEmptyTextNodes && remainingText.length == 0)
            deletedNodes.push(textNode);
          else {
            if (currentText != remainingText) {
              const textNodeDescriptor = textNode.toDescriptor();
              history.push([
                {
                  command: COMMAND_REPLACE_TEXT,
                  nodeIndex: textNode.getIndex(),
                  prevState: textNodeDescriptor,
                },
              ]);
              textNode.setChild(remainingText);
            }
            newStartP.push(textNode);
          }
        }
      }

      for (let i = startIdx + 1; i < endIdx; i++) {
        deletedNodes.push(sourceTree[startPIdx][i]);
      }

      if (endNode?.getType() == 'emoji') deletedNodes.push(endNode);

      if (endNode && endNode.isTextNode()) {
        const textNode = endNode as TextNode;
        const currentText = textNode.getChildren() ?? '';
        const textNodeDescriptor = textNode.toDescriptor();
        const remainingText = currentText.slice(selection.endSelection.offset);
        if (shouldRemoveEmptyTextNodes && remainingText.length == 0) {
          deletedNodes.push(textNode);
        } else {
          if (currentText != remainingText) {
            history.push([
              {
                command: COMMAND_REPLACE_TEXT,
                nodeIndex: textNode.getIndex(),
                prevState: textNodeDescriptor,
              },
            ]);

            textNode.setChild(remainingText);
            newStartP.push(textNode);
          }
        }
      }

      if (deletedNodes.length > 0)
        history.push([
          {
            command: COMMAND_REMOVE_NODE,
            nodeIndex: -1,
            prevState: deletedNodes,
            prevNodeIndexInTree: findNodeBefore(
              sourceTree,
              deletedNodes[0].getIndex(),
            )?.getIndex(),
            nextNodeIndexInTree: findNodeAfter(
              sourceTree,
              deletedNodes[deletedNodes.length - 1].getIndex(),
            )?.getIndex(),
          },
        ]);

      newStartP.push(...sourceTree[startPIdx].slice(endIdx + 1));
      newTree.push(newStartP);
      newTree.push(...sourceTree.slice(endPIdx + 1));
      if (startNode) {
        const isStartNodeRemoved =
          deletedNodes.find((n) => n.getIndex() == startNode?.getIndex()) !=
          undefined;

        if (!isStartNodeRemoved)
          setSelection({
            nodeIndex: startNode.getIndex(),
            offset: startSelection.offset,
          });
        else {
          setSelection(
            getSelectionAfterNodeRemove(sourceTree, startNode.getIndex()),
          );
        }
      } else setSelection(ALWAYS_IN_DOM_NODE_SELECTION);
      return makeTreeNonEmpty(newTree);
    }

    newTree.push(...sourceTree.slice(0, startPIdx));
    const newStartP = [...sourceTree[startPIdx].slice(0, startIdx)];
    const deletedNodes: (EditorNode | EditorNode[])[] = [];

    if (startNode?.isTextNode()) {
      const textNode = startNode as TextNode;
      const currentText = textNode.getChildren() ?? '';
      const remainingText = currentText.slice(
        0,
        selection.startSelection.offset,
      );

      if (shouldRemoveEmptyTextNodes && remainingText.length == 0) {
        deletedNodes.push(textNode);
      } else {
        if (currentText != remainingText) {
          const textNodeDescriptor = textNode.toDescriptor();
          history.push([
            {
              command: COMMAND_REPLACE_TEXT,
              nodeIndex: textNode.getIndex(),
              prevState: textNodeDescriptor,
            },
          ]);
          textNode.setChild(remainingText);
        }
        newStartP.push(textNode);
      }
    } else if (startNode != null) newStartP.push(startNode);

    const startPToBeRemovedNodes = sourceTree[startPIdx].slice(startIdx + 1);
    if (startPToBeRemovedNodes.length > 0)
      deletedNodes.push(...startPToBeRemovedNodes);
    for (let i = startPIdx + 1; i < endPIdx; ++i)
      deletedNodes.push(...sourceTree[i]);
    const endPToBeRemovedNodes = sourceTree[endPIdx].slice(0, endIdx);
    if (endPToBeRemovedNodes.length > 0)
      deletedNodes.push(...endPToBeRemovedNodes);

    const newEndP = [];

    if (endNode && endNode.isTextNode()) {
      const textNode = endNode as TextNode;
      const currentText = textNode.getChildren() ?? '';
      const textNodeDescriptor = textNode.toDescriptor();
      const remainingText = currentText.slice(selection.endSelection.offset);
      if (shouldRemoveEmptyTextNodes && remainingText.length == 0) {
        deletedNodes.push(textNode);
      } else {
        if (currentText != remainingText) {
          history.push([
            {
              command: COMMAND_REPLACE_TEXT,
              nodeIndex: textNode.getIndex(),
              prevState: textNodeDescriptor,
            },
          ]);

          textNode.setChild(remainingText);
          newEndP.push(textNode);
        }
      }
    }

    newEndP.push(...sourceTree[endPIdx].slice(endIdx + 1));

    if (endNode && !endNode?.isTextNode()) deletedNodes.push(endNode);

    const firstDeletedNode = Array.isArray(deletedNodes[0])
      ? deletedNodes[0][0]
      : deletedNodes[0];
    const lastIdx = deletedNodes.length - 1;
    const lastDeletedNode = Array.isArray(deletedNodes[lastIdx])
      ? deletedNodes[lastIdx][0]
      : deletedNodes[lastIdx];

    history.push([
      {
        command: COMMAND_REMOVE_NODE,
        prevState: deletedNodes,
        nodeIndex: -1,
        prevNodeIndexInTree: findNodeBefore(
          sourceTree,
          firstDeletedNode.getIndex(),
        )?.getIndex(),
        nextNodeIndexInTree: findNodeAfter(
          sourceTree,
          lastDeletedNode.getIndex(),
        )?.getIndex(),
      },
    ]);

    newStartP.push(...newEndP);
    newTree.push(newStartP);

    newTree.push(...sourceTree.slice(endPIdx + 1));

    if (startNode) {
      const isStartNodeRemoved =
        deletedNodes
          .flat()
          .find((n) => n.getIndex() == startNode?.getIndex()) != undefined;

      if (!isStartNodeRemoved)
        setSelection({
          nodeIndex: startNode.getIndex(),
          offset: startSelection.offset,
        });
      else
        setSelection(
          getSelectionAfterNodeRemove(sourceTree, startNode.getIndex()),
        );
    } else setSelection(ALWAYS_IN_DOM_NODE_SELECTION);
    return makeTreeNonEmpty(newTree);
  };

  const handleInputSelectionChange = () => {
    const selection = document.getSelection();
    if (selection == null || selection.rangeCount === 0) return;

    const range = selection.getRangeAt(0);
    if (!inputRef.current?.contains(range.commonAncestorContainer)) {
      return;
    }

    const startSelection = convertDomSelectionToEditorSelection(
      range.startContainer,
      range.startOffset,
    );

    const endSelection = convertDomSelectionToEditorSelection(
      range.endContainer,
      range.endOffset,
    );

    if (startSelection == null) return;

    const currentSelection = getSelection();
    if (currentSelection == null) {
      setSelection({
        ...startSelection,
        ...endSelection,
      });
    } else if (
      !areNodeSelectionEqual(currentSelection.startSelection, startSelection) ||
      !areNodeSelectionEqual(currentSelection.endSelection, endSelection)
    ) {
      setSelection(
        {
          ...startSelection,
        },
        endSelection != undefined
          ? {
              ...endSelection,
            }
          : undefined,
      );
    }
  };

  const handleInsertSuggestion = (suggestion: string) => {
    const nodes = convertTextToNodes(suggestion, true);
    if (nodes.length == 0) return;
    insertUneditableNodesInSelection(nodes.flat());
  };

  const insertNewParagraph = () => {
    const newTree = removeNodesInSelection(true);
    const paragraphNode = new ParagraphNode(assignNodeIndex());
    const selection = getSelection()?.startSelection; // todo:  check;

    if (selection == null) return; //todo: fix, selection cannot be null

    const selectedNode = findNode(newTree, selection.nodeIndex); // todo: check;
    if (selectedNode == null) return;
    const [pIdx, nodeIdx] = getNodeIndexInTree(
      newTree,
      selectedNode.getIndex(),
    );

    const selectedParagraphClone = [...newTree[pIdx]];
    const selectedParagraphNode = selectedParagraphClone[0];
    const lastNodeOfSelectedP =
      selectedParagraphClone[selectedParagraphClone.length - 1];

    let nextSelectionNodeIdx = paragraphNode.getIndex();

    if (selectedNode?.isTextNode()) {
      const text = (selectedNode as TextNode).getChildren();

      const isInsertedAtBegining = selection.offset == 0;
      const isInsertedAtEnd =
        selection.nodeIndex == lastNodeOfSelectedP.getIndex()
          ? lastNodeOfSelectedP.getType() == 'text'
            ? selection.offset == lastNodeOfSelectedP.getChildLength()
            : true
          : false;

      if (isInsertedAtBegining || isInsertedAtEnd) {
        const slicePostion = isInsertedAtBegining ? nodeIdx : nodeIdx + 1;
        const pSubTree = newTree[pIdx].slice(0, slicePostion);
        const newPSubTree = [
          paragraphNode,
          ...newTree[pIdx].slice(slicePostion),
        ];
        const finalTree = [
          ...newTree.slice(0, pIdx),
          pSubTree,
          newPSubTree,
          ...newTree.slice(pIdx + 1),
        ];

        setTree(finalTree);

        if (isInsertedAtBegining) {
          if (newPSubTree[1] != null && newPSubTree[1].getType() == 'text')
            nextSelectionNodeIdx = newPSubTree[1].getIndex();

          history.push([
            {
              command: COMMAND_REPLACE_PARAGRAPH,
              nodeIndex: selectedParagraphNode.getIndex(),
              prevState: selectedParagraphClone,
            },
          ]);
        }
      } else {
        if (text != null) {
          const pSubTree = newTree[pIdx].slice(0, nodeIdx);
          const newPSubTree = [paragraphNode];

          const beforeText = text.slice(0, selection.offset);
          const afterText = text.slice(selection.offset);

          const format = (selectedNode as TextNode).getFormat();
          if (beforeText.length > 0) {
            const textNode = new TextNode(assignNodeIndex());
            textNode.setChild(beforeText);
            textNode.setFormat(format);
            pSubTree.push(textNode);
          }

          if (afterText.length > 0) {
            const textNode = new TextNode(assignNodeIndex());
            textNode.setChild(afterText);
            textNode.setFormat(format);
            newPSubTree.push(textNode);
          }
          newPSubTree.push(...newTree[pIdx].slice(nodeIdx + 1));

          if (newPSubTree[1] != null && newPSubTree[1].getType() == 'text')
            nextSelectionNodeIdx = newPSubTree[1].getIndex();

          const finalTree = [
            ...newTree.slice(0, pIdx),
            pSubTree,
            newPSubTree,
            ...newTree.slice(pIdx + 1),
          ];

          setTree(finalTree);

          history.push([
            {
              command: COMMAND_REPLACE_PARAGRAPH,
              nodeIndex: selectedParagraphNode.getIndex(),
              prevState: selectedParagraphClone,
            },
          ]);
        } else {
          throw new Error(
            'tries to insert paragraph at a text node with null content',
          );
        }
      }
    } else {
      const pSubTree = newTree[pIdx].slice(0, nodeIdx + 1);
      const newPSubTree = [paragraphNode, ...newTree[pIdx].slice(nodeIdx + 1)];
      const finalTree = [
        ...newTree.slice(0, pIdx),
        pSubTree,
        newPSubTree,
        ...newTree.slice(pIdx + 1),
      ];

      setTree(finalTree);

      history.push([
        {
          command: COMMAND_REPLACE_PARAGRAPH,
          nodeIndex: selectedParagraphNode.getIndex(),
          prevState: selectedParagraphClone,
        },
      ]);
    }

    history.pushAndCommit([
      {
        command: COMMAND_INSERT_PARAGRAPH,
        nodeIndex: paragraphNode.getIndex(),
        prevState: null,
      },
    ]);

    setSelection({
      nodeIndex: nextSelectionNodeIdx,
      offset: 0,
    });
  };

  const insertUneditableNodesInSelection = (nodes: EditorNode[]) => {
    if (nodes.length == 0) return;
    let newTree = removeNodesInSelection(true);
    const selection = getSelection()?.startSelection;
    const selectedNodeOffset = selection?.offset ?? 0;
    const selectedNode = findNode(newTree, selection?.nodeIndex);

    if (selectedNode != null) {
      const [subtreeIdx, nodeIdxInTree] = getNodeIndexInTree(
        newTree,
        selectedNode.getIndex(),
      );
      const isInsertAtBeginingOrEndOfTextNode =
        selectedNode.getType() == 'text' &&
        (selectedNodeOffset == (selectedNode as TextNode).getChildLength() ||
          selectedNodeOffset == 0);

      if (
        selectedNode.getType() != 'text' ||
        isInsertAtBeginingOrEndOfTextNode
      ) {
        const offset =
          selectedNode.getType() == 'text' && selectedNodeOffset == 0 ? 0 : 1;

        // calculating tree
        const subTree = newTree[subtreeIdx];
        const newSubTree = [
          ...subTree.slice(0, nodeIdxInTree + offset),
          ...nodes,
          ...subTree.slice(nodeIdxInTree + offset),
        ];
        newTree[subtreeIdx] = newSubTree;
        setTree(newTree);
      } else {
        const selectedTextNode = selectedNode as TextNode;
        const text = selectedTextNode.getChildren();
        if (text != null) {
          const [updatedTree, beforeTextNode, afterTextNode] =
            breakAndReplaceTextNode(
              newTree,
              selectedTextNode,
              selectedNodeOffset,
              assignNodeIndex,
            );

          newTree = updatedTree;
          newTree = insertNodesInBetween(
            newTree,
            nodes,
            beforeTextNode.getIndex(),
            afterTextNode.getIndex(),
          );
          setTree(newTree);

          history.push([
            {
              command: COMMAND_INSERT_TEXT,
              nodeIndex: afterTextNode.getIndex(),
              prevState: null,
            },
            {
              command: COMMAND_INSERT_TEXT,
              nodeIndex: beforeTextNode.getIndex(),
              prevState: text,
            },
          ]);
        } else {
          throw new Error(
            'tries to insert emoji at a text node with null content',
          );
        }
      }
    } else {
      // todo: remove: null selection is not meaningful anymore
      newTree[0] = [newTree[0][0], ...nodes, ...newTree[0].slice(1)];
      setTree(newTree);
    }

    history.pushAndCommit(
      nodes.map((node) => ({
        command: COMMAND_INSERT_UNEDITABLE_NODE,
        nodeIndex: node.getIndex(),
        prevState: null,
      })),
    );

    const lastNode = nodes[nodes.length - 1];
    setSelection({
      nodeIndex: lastNode.getIndex(),
      offset: 0,
    });

    inputRef.current?.focus();
  };

  const insertEmoji = (emoji: string) => {
    if (!shouldRenderEmojis) {
      handleInsertTextFromKeyboard(emoji);
      return;
    }
    const emojiNode = new EmojiNode(assignNodeIndex(), emoji, renderEmoji);
    insertUneditableNodesInSelection([emojiNode]);
  };

  const getEditorSelectedNode = () => {
    const selection = getSelection();
    if (selection == null) return null;
    const startNodeIndex = selection.startSelection.nodeIndex;
    const startNode = getNodeInTreeByIndex(startNodeIndex);
    const endNodeIndex = selection.endSelection.nodeIndex;
    const endNode = getNodeInTreeByIndex(endNodeIndex);
    return { startNode, endNode };
  };

  const getNodeInTreeByIndex = (nodeIndex: number | undefined) => {
    if (nodeIndex == undefined) return null;
    return tree.flat().find((node) => node.getIndex() == nodeIndex) ?? null;
  };

  const makeTreeNonEmpty = (tree: Tree): Tree => {
    if (tree.length == 0) {
      setSelection(ALWAYS_IN_DOM_NODE_SELECTION);
      return [[new ParagraphNode(ALWAYS_IN_DOM_NODE_INDEX)]];
    }
    return [...tree];
  };

  const forceRemountEditor = () => {
    updateEditorKey((key) => key + 1);
  };

  const resetEditor = () => {
    editorState.reset();
  };

  const removeSuggestionHistory = () => {
    const suggestionHistory = [];
    let transactionId = undefined;

    do {
      const prevState = history.pop() as HistoryCommand;
      if (transactionId == undefined) transactionId = prevState.transactionId;
      suggestionHistory.push(prevState);
    } while (transactionId == history.top()?.transactionId);

    return suggestionHistory;
  };

  const acceptSuggestion = () => {
    const ghostNodes = findGhostNodes(tree);
    if (ghostNodes.length == 0) return;

    const firstGhost = ghostNodes[0];
    const lastGhost = ghostNodes[ghostNodes.length - 1];
    const [pIdx, firstIdx] = getNodeIndexInTree(tree, firstGhost.getIndex());
    const [, lastIdx] = getNodeIndexInTree(tree, lastGhost.getIndex());
    const paragraph = tree[pIdx];

    const prevNode = paragraph[firstIdx - 1];
    const nextNode =
      lastIdx + 1 < paragraph.length ? paragraph[lastIdx + 1] : null;
    const prevTextNode = prevNode?.isTextNode() ? (prevNode as TextNode) : null;
    const nextTextNode = nextNode?.isTextNode() ? (nextNode as TextNode) : null;

    const ghostIndices = new Set(ghostNodes.map((node) => node.getIndex()));
    const suggestionHistory = removeSuggestionHistory();
    const preSuggestionSelection = suggestionHistory.find((h) =>
      ghostIndices.has(h.nodeIndex),
    )?.selection;

    const acceptHistory: Optional<
      Omit<HistoryCommand, 'transactionId'>,
      'selection'
    >[] = suggestionHistory
      .filter((h) => !ghostIndices.has(h.nodeIndex))
      .reverse();

    const acceptedNodes: EditorNode[] = [];
    let consumedPrev = false;
    let consumedNext = false;
    let acceptedSelection = {
      nodeIndex: lastGhost.getIndex(),
      offset: 0,
    };

    const run = paragraph.slice(firstIdx, lastIdx + 1);
    run.forEach((node, runIdx) => {
      const isFirstInRun = runIdx == 0;
      const isLastInRun = runIdx == run.length - 1;

      if (node.getType() == 'ghostEmoji') {
        const emojiNode = (node as GhostEmojiNode).toEmojiNode();
        acceptedNodes.push(emojiNode);
        acceptHistory.push({
          command: COMMAND_INSERT_UNEDITABLE_NODE,
          nodeIndex: emojiNode.getIndex(),
          prevState: null,
          selection: preSuggestionSelection,
        });
        acceptedSelection = { nodeIndex: emojiNode.getIndex(), offset: 0 };
      } else if (node.getType() == 'ghostText') {
        const ghostText = (node as GhostTextNode).getChildren();

        if (isFirstInRun && prevTextNode != null) {
          const prevText = prevTextNode.getChildren() ?? '';
          const newNode = prevTextNode.clone();
          consumedPrev = true;

          if (isLastInRun && nextTextNode != null) {
            const nextText = nextTextNode.getChildren() ?? '';
            newNode.setChild(prevText + ghostText + nextText);
            consumedNext = true;
            acceptHistory.push({
              command: COMMAND_INSERT_TEXT,
              nodeIndex: prevTextNode.getIndex(),
              prevState: prevText + nextText,
              selection: preSuggestionSelection,
            });
          } else {
            newNode.setChild(prevText + ghostText);
            acceptHistory.push({
              command: COMMAND_INSERT_TEXT,
              nodeIndex: prevTextNode.getIndex(),
              prevState: prevText,
              selection: preSuggestionSelection,
            });
          }
          acceptedNodes.push(newNode);
          acceptedSelection = {
            nodeIndex: prevTextNode.getIndex(),
            offset: prevText.length + ghostText.length,
          };
        } else if (isLastInRun && nextTextNode != null) {
          const nextText = nextTextNode.getChildren() ?? '';
          const newNode = nextTextNode.clone();
          newNode.setChild(ghostText + nextText);
          consumedNext = true;
          acceptedNodes.push(newNode);
          acceptHistory.push({
            command: COMMAND_INSERT_TEXT,
            nodeIndex: nextTextNode.getIndex(),
            prevState: nextText,
            selection: preSuggestionSelection,
          });
          acceptedSelection = {
            nodeIndex: nextTextNode.getIndex(),
            offset: ghostText.length,
          };
        } else {
          const textNode = new TextNode(node.getIndex());
          textNode.setChild(ghostText);
          acceptedNodes.push(textNode);
          acceptHistory.push({
            command: COMMAND_INSERT_TEXT,
            nodeIndex: textNode.getIndex(),
            prevState: null,
            selection: preSuggestionSelection,
          });
          acceptedSelection = {
            nodeIndex: textNode.getIndex(),
            offset: textNode.getChildLength(),
          };
        }
      }
    });

    const newParagraph = [
      ...paragraph.slice(0, consumedPrev ? firstIdx - 1 : firstIdx),
      ...acceptedNodes,
      ...paragraph.slice(consumedNext ? lastIdx + 2 : lastIdx + 1),
    ];
    const newTree = [...tree];
    newTree[pIdx] = newParagraph;

    history.pushAndCommit(acceptHistory);
    setSelection(acceptedSelection);
    setTree(newTree);
  };

  const removeSuggestionFromTree = (
    tree: Tree,
    keepCurrentSelection: boolean,
  ) => {
    const ghostNodes = findGhostNodes(tree);
    if (ghostNodes.length == 0) return tree;

    if (keepCurrentSelection) {
      const firstGhost = ghostNodes[0];
      const lastGhost = ghostNodes[ghostNodes.length - 1];
      const ghostIndices = new Set(ghostNodes.map((node) => node.getIndex()));

      const getSelectionOutsideSuggestion = () => {
        const prevNode = findNodeBefore(tree, firstGhost.getIndex());
        if (prevNode) {
          return {
            nodeIndex: prevNode.getIndex(),
            offset: prevNode.isTextNode() ? prevNode.getChildLength() : 0,
          };
        }
        const nextNode = findNodeAfter(tree, lastGhost.getIndex());
        if (nextNode) {
          return {
            nodeIndex: nextNode.getIndex(),
            offset: 0,
          };
        }
        return ALWAYS_IN_DOM_NODE_SELECTION;
      };

      const currentSelection = getSelection();
      if (currentSelection) {
        const { startSelection, endSelection } = currentSelection;
        const newStartSelection = ghostIndices.has(startSelection.nodeIndex)
          ? getSelectionOutsideSuggestion()
          : startSelection;
        const newEndSelection = ghostIndices.has(endSelection.nodeIndex)
          ? getSelectionOutsideSuggestion()
          : endSelection;
        setSelection(newStartSelection, newEndSelection);
      }

      // reconcile history, we cannot throw away because changes related to other nodes will be removed too.
      const histItems = removeSuggestionHistory();
      const topValidHistory = history.top();
      history.setHistoryStack([
        ...history.getHistoryStack(),
        ...histItems
          .filter((h) => !ghostIndices.has(h.nodeIndex))
          .map((h) => ({
            ...h,
            transactionId: topValidHistory.transactionId,
          })),
      ]);

      const newTree = tree.map((subTree) =>
        subTree.filter((node) => !node.isGhost()),
      );
      return newTree;
    } else {
      const newTree = handleUndo();
      return newTree;
    }
  };

  const rejectSuggestion = () => {
    const newTree = removeSuggestionFromTree(tree, false);
    setTree(newTree);
  };

  useLayoutEffect(() => {
    let selection = getSelection();
    const selectedNodes = getEditorSelectedNode();
    // todo: check
    const nextSelectedNode =
      selectedNodes?.startNode != null
        ? getNextNode(tree, selectedNodes?.startNode)
        : null;
    if (
      selectedNodes?.startNode?.getType() == 'emoji' &&
      nextSelectedNode?.getType() == 'text'
    ) {
      setSelection({
        nodeIndex: nextSelectedNode.getIndex(),
        offset: 0,
      });
    }

    selection = getSelection();
    if (selection == null) return;

    const { startSelection, endSelection } = selection;

    if (isEditorSelectionCollapsed(selection)) {
      const nodeIndex = startSelection.nodeIndex;
      const selectedNodes = getEditorSelectedNode();
      const nodeElement = getDomNodeByNodeIndex(nodeIndex);
      if (nodeElement == null) return;

      const container = inputRef?.current;
      const shouldScroll = isElementInView(container, nodeElement);

      if (shouldScroll)
        nodeElement.scrollIntoView({ block: 'nearest', inline: 'nearest' });

      if (selectedNodes?.startNode?.isTextNode())
        setCaretPosition(nodeElement, startSelection.offset);
      else setCaretAfter(nodeElement);
    } else {
      const selectedNodes = getEditorSelectedNode();
      const startNode = selectedNodes?.startNode;
      const endNode = selectedNodes?.endNode;
      if (startNode == null || endNode == null) return;

      selectRangeInDom(
        startNode,
        startSelection.offset,
        endNode,
        endSelection.offset,
      );
    }
  }, [tree]);

  return {
    acceptSuggestion,
    rejectSuggestion,
    insertEmoji,
    insertNewParagraph,
    handleKeyDown,
    handleOnBeforeInput,
    handleSelectionChange: handleInputSelectionChange,
    handlePaste,
    handleCut,
    handleOnInput,
    handleInsertSuggestion,
    clearAndSetContent,
    resetEditor,
    formatText,
    undo,
  };
};

export { useController };
