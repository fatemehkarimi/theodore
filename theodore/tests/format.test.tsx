import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from '@rstest/core';
import { useRef, type RefObject } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  convertTreeToMarkdown,
  convertTreeToText,
  getSelectionFormat,
  Theodore,
  type EditorState,
  type TheodoreHandle,
  type TheodoreTree,
  useEditorState,
} from '../src/index';
import EmojiNode from '../src/nodes/emojiNode/EmojiNode';
import { GhostTextNode } from '../src/nodes/ghostTextNode/GhostTextNode';
import ParagraphNode from '../src/nodes/paragraphNode/ParagraphNode';
import {
  TEXT_FORMAT_BOLD,
  TEXT_FORMAT_ITALIC,
  TEXT_FORMAT_NONE,
} from '../src/nodes/textNode/format';
import { TextNode } from '../src/nodes/textNode/TextNode';

const renderEmoji = (emoji: string) => <span>{emoji}</span>;

type Holder = {
  editorState: EditorState | null;
  theodoreRef: RefObject<TheodoreHandle> | null;
};

const setupEditor = async () => {
  const user = userEvent.setup();
  const holder: Holder = { editorState: null, theodoreRef: null };

  const Host = () => {
    const theodoreRef = useRef<TheodoreHandle>(null);
    const editorState = useEditorState();
    holder.editorState = editorState;
    holder.theodoreRef = theodoreRef;

    return (
      <Theodore
        theodoreRef={theodoreRef}
        editorState={editorState}
        renderEmoji={renderEmoji}
        data-testid="editor"
      />
    );
  };

  render(<Host />);
  const editor = screen.getByTestId('editor');
  await user.click(editor);

  const getTree = () => holder.editorState!.tree;
  const getTextNodes = () =>
    getTree()
      .flat()
      .filter((node) => node.isTextNode()) as TextNode[];
  const describeTextNodes = () =>
    getTextNodes().map((node) => [node.getChildren(), node.getFormat()]);

  const select = async (
    start: { nodeIndex: number; offset: number },
    end?: { nodeIndex: number; offset: number },
  ) => {
    // let pending dom selection changes settle before setting the selection
    await delay(50);
    const getTextDomNode = (nodeIndex: number) => {
      const textDomNode = editor.querySelector(
        `[data-node-index="${nodeIndex}"]`,
      )?.firstChild;
      if (textDomNode?.nodeType !== Node.TEXT_NODE)
        throw new Error(`node ${nodeIndex} is not a rendered text node`);
      return textDomNode;
    };
    const finalEnd = end ?? start;
    const range = document.createRange();
    range.setStart(getTextDomNode(start.nodeIndex), start.offset);
    range.setEnd(getTextDomNode(finalEnd.nodeIndex), finalEnd.offset);
    const domSelection = document.getSelection()!;
    domSelection.removeAllRanges();
    domSelection.addRange(range);
    holder.editorState!.selectionHandle.setSelection(start, end);
  };

  const toggleFormat = (format: 'bold' | 'italic') =>
    act(() => holder.theodoreRef!.current!.toggleFormat(format));

  return {
    user,
    editor,
    getTree,
    getTextNodes,
    describeTextNodes,
    select,
    toggleFormat,
  };
};

const textNode = (nodeIndex: number, text: string, format = 0) => {
  const node = new TextNode(nodeIndex);
  node.setChild(text);
  node.setFormat(format);
  return node;
};

describe('text formatting', () => {
  it('should bold a selection that spans two paragraphs and undo it', async () => {
    const { user, editor, getTree, getTextNodes, select, toggleFormat } =
      await setupEditor();

    await user.keyboard('hello world{Enter}foo bar');
    await waitFor(() =>
      expect(convertTreeToText(getTree())).toBe('hello world\nfoo bar'),
    );
    const [first, second] = getTextNodes();

    await select(
      { nodeIndex: first.getIndex(), offset: 6 },
      { nodeIndex: second.getIndex(), offset: 3 },
    );
    await toggleFormat('bold');

    await waitFor(() => {
      const tree = getTree();
      expect(tree).toHaveLength(2);
      expect(
        tree.map((p) =>
          p
            .slice(1)
            .map((node) => [
              node.getChildren(),
              (node as TextNode).getFormat(),
            ]),
        ),
      ).toEqual([
        [
          ['hello ', TEXT_FORMAT_NONE],
          ['world', TEXT_FORMAT_BOLD],
        ],
        [
          ['foo', TEXT_FORMAT_BOLD],
          [' bar', TEXT_FORMAT_NONE],
        ],
      ]);
      // original nodes are kept for the unchanged / first part
      expect(tree[0][1].getIndex()).toBe(first.getIndex());
      expect(tree[1][1].getIndex()).toBe(second.getIndex());
    });

    const boldSpans = editor.querySelectorAll('.theodore_bold');
    expect(Array.from(boldSpans).map((el) => el.textContent)).toEqual([
      'world',
      'foo',
    ]);
    expect(convertTreeToText(getTree())).toBe('hello world\nfoo bar');
    expect(convertTreeToMarkdown(getTree())).toBe(
      'hello **world**\n**foo** bar',
    );

    await user.keyboard('{Control>}z{/Control}');

    await waitFor(() => {
      const tree = getTree();
      expect(
        tree.map((p) =>
          p
            .slice(1)
            .map((node) => [
              node.getChildren(),
              (node as TextNode).getFormat(),
            ]),
        ),
      ).toEqual([
        [['hello world', TEXT_FORMAT_NONE]],
        [['foo bar', TEXT_FORMAT_NONE]],
      ]);
    });
    expect(editor.querySelectorAll('.theodore_bold')).toHaveLength(0);
  });

  it('should split a node into three when formatting its middle with ctrl+b', async () => {
    const { user, getTree, getTextNodes, describeTextNodes, select } =
      await setupEditor();

    await user.keyboard('hello');
    await waitFor(() => expect(convertTreeToText(getTree())).toBe('hello'));
    const [node] = getTextNodes();

    await select(
      { nodeIndex: node.getIndex(), offset: 1 },
      { nodeIndex: node.getIndex(), offset: 3 },
    );
    await user.keyboard('{Control>}b{/Control}');

    await waitFor(() =>
      expect(describeTextNodes()).toEqual([
        ['h', TEXT_FORMAT_NONE],
        ['el', TEXT_FORMAT_BOLD],
        ['lo', TEXT_FORMAT_NONE],
      ]),
    );
    expect(convertTreeToMarkdown(getTree())).toBe('h**el**lo');
  });

  it('should remove the format when all selected text already has it', async () => {
    const {
      user,
      getTree,
      getTextNodes,
      describeTextNodes,
      select,
      toggleFormat,
    } = await setupEditor();

    await user.keyboard('hello world');
    await waitFor(() =>
      expect(convertTreeToText(getTree())).toBe('hello world'),
    );
    const [node] = getTextNodes();

    await select(
      { nodeIndex: node.getIndex(), offset: 0 },
      { nodeIndex: node.getIndex(), offset: 5 },
    );
    await toggleFormat('bold');
    await waitFor(() =>
      expect(describeTextNodes()).toEqual([
        ['hello', TEXT_FORMAT_BOLD],
        [' world', TEXT_FORMAT_NONE],
      ]),
    );

    // select "hello world": partially bold, so bold is applied to all of it
    const [boldNode, plainNode] = getTextNodes();
    await select(
      { nodeIndex: boldNode.getIndex(), offset: 0 },
      { nodeIndex: plainNode.getIndex(), offset: 6 },
    );
    await toggleFormat('bold');
    await waitFor(() =>
      expect(describeTextNodes()).toEqual([
        ['hello', TEXT_FORMAT_BOLD],
        [' world', TEXT_FORMAT_BOLD],
      ]),
    );
    expect(convertTreeToMarkdown(getTree())).toBe('**hello world**');

    // everything is bold now, so toggling removes it
    await select(
      { nodeIndex: boldNode.getIndex(), offset: 0 },
      { nodeIndex: plainNode.getIndex(), offset: 6 },
    );
    await toggleFormat('bold');
    await waitFor(() =>
      expect(describeTextNodes()).toEqual([
        ['hello', TEXT_FORMAT_NONE],
        [' world', TEXT_FORMAT_NONE],
      ]),
    );
    expect(convertTreeToMarkdown(getTree())).toBe('hello world');
  });

  it('should combine bold and italic', async () => {
    const {
      user,
      editor,
      getTree,
      getTextNodes,
      describeTextNodes,
      select,
      toggleFormat,
    } = await setupEditor();

    await user.keyboard('hello');
    await waitFor(() => expect(convertTreeToText(getTree())).toBe('hello'));
    const [node] = getTextNodes();
    const selectAll = () =>
      select(
        { nodeIndex: node.getIndex(), offset: 0 },
        { nodeIndex: node.getIndex(), offset: 5 },
      );

    await selectAll();
    await toggleFormat('bold');
    await selectAll();
    await user.keyboard('{Control>}i{/Control}');

    await waitFor(() =>
      expect(describeTextNodes()).toEqual([
        ['hello', TEXT_FORMAT_BOLD | TEXT_FORMAT_ITALIC],
      ]),
    );
    const span = editor.querySelector('.theodore_textNode');
    expect(span?.classList.contains('theodore_bold')).toBe(true);
    expect(span?.classList.contains('theodore_italic')).toBe(true);
    expect(convertTreeToMarkdown(getTree())).toBe('***hello***');
  });

  it('should keep the format on both halves when pressing enter inside a bold node', async () => {
    const {
      user,
      getTree,
      getTextNodes,
      describeTextNodes,
      select,
      toggleFormat,
    } = await setupEditor();

    await user.keyboard('hello');
    await waitFor(() => expect(convertTreeToText(getTree())).toBe('hello'));
    const [node] = getTextNodes();

    await select(
      { nodeIndex: node.getIndex(), offset: 0 },
      { nodeIndex: node.getIndex(), offset: 5 },
    );
    await toggleFormat('bold');
    await select({ nodeIndex: node.getIndex(), offset: 2 });
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(getTree()).toHaveLength(2);
      expect(describeTextNodes()).toEqual([
        ['he', TEXT_FORMAT_BOLD],
        ['llo', TEXT_FORMAT_BOLD],
      ]);
    });
    expect(convertTreeToMarkdown(getTree())).toBe('**he**\n**llo**');
  });

  it('should type formatted text after toggling bold with a collapsed caret', async () => {
    const { user, getTree, describeTextNodes } = await setupEditor();

    await user.keyboard('ab');
    await user.keyboard('{Control>}b{/Control}');
    await user.keyboard('cd');
    await waitFor(() =>
      expect(describeTextNodes()).toEqual([
        ['ab', TEXT_FORMAT_NONE],
        ['cd', TEXT_FORMAT_BOLD],
      ]),
    );

    await user.keyboard('{Control>}b{/Control}');
    await user.keyboard('e');
    await waitFor(() =>
      expect(describeTextNodes()).toEqual([
        ['ab', TEXT_FORMAT_NONE],
        ['cd', TEXT_FORMAT_BOLD],
        ['e', TEXT_FORMAT_NONE],
      ]),
    );
    expect(convertTreeToMarkdown(getTree())).toBe('ab**cd**e');
  });

  it('should split the text node when typing with a pending format in the middle of it, and undo it', async () => {
    const { user, getTree, getTextNodes, describeTextNodes, select } =
      await setupEditor();

    await user.keyboard('abcd');
    await waitFor(() => expect(convertTreeToText(getTree())).toBe('abcd'));
    const [node] = getTextNodes();

    await select({ nodeIndex: node.getIndex(), offset: 2 });
    await user.keyboard('{Control>}b{/Control}X');
    await waitFor(() =>
      expect(describeTextNodes()).toEqual([
        ['ab', TEXT_FORMAT_NONE],
        ['X', TEXT_FORMAT_BOLD],
        ['cd', TEXT_FORMAT_NONE],
      ]),
    );

    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() =>
      expect(describeTextNodes()).toEqual([['abcd', TEXT_FORMAT_NONE]]),
    );
  });

  it('should drop the pending format when the selection changes', async () => {
    const { user, getTree, getTextNodes, describeTextNodes, select } =
      await setupEditor();

    await user.keyboard('ab');
    await waitFor(() => expect(convertTreeToText(getTree())).toBe('ab'));
    const [node] = getTextNodes();

    await user.keyboard('{Control>}b{/Control}');
    await select({ nodeIndex: node.getIndex(), offset: 1 });
    await user.keyboard('x');

    await waitFor(() =>
      expect(describeTextNodes()).toEqual([['axb', TEXT_FORMAT_NONE]]),
    );
  });
});

describe('getSelectionFormat', () => {
  const tree: TheodoreTree = [
    [
      new ParagraphNode(1),
      textNode(2, 'ab', TEXT_FORMAT_BOLD),
      textNode(3, 'cd', TEXT_FORMAT_BOLD | TEXT_FORMAT_ITALIC),
      textNode(4, 'ef'),
    ],
  ];

  it('should return the format of the caret text node', () => {
    expect(
      getSelectionFormat(tree, {
        startSelection: { nodeIndex: 3, offset: 1 },
        endSelection: { nodeIndex: 3, offset: 1 },
      }),
    ).toEqual({ bold: true, italic: true });
  });

  it('should return formats shared by all selected text', () => {
    expect(
      getSelectionFormat(tree, {
        startSelection: { nodeIndex: 2, offset: 0 },
        endSelection: { nodeIndex: 3, offset: 2 },
      }),
    ).toEqual({ bold: true, italic: false });
    expect(
      getSelectionFormat(tree, {
        startSelection: { nodeIndex: 2, offset: 0 },
        endSelection: { nodeIndex: 4, offset: 1 },
      }),
    ).toEqual({ bold: false, italic: false });
    // selection ends at offset 0 of node 4, so node 4 is not selected
    expect(
      getSelectionFormat(tree, {
        startSelection: { nodeIndex: 2, offset: 0 },
        endSelection: { nodeIndex: 4, offset: 0 },
      }),
    ).toEqual({ bold: true, italic: false });
  });
});

describe('convertTreeToMarkdown', () => {
  const paragraph = (nodeIndex: number, ...nodes: TheodoreTree[number]) => [
    new ParagraphNode(nodeIndex),
    ...nodes,
  ];

  it('should escape markdown characters', () => {
    expect(convertTreeToMarkdown([paragraph(1, textNode(2, 'a*b_c\\'))])).toBe(
      'a\\*b\\_c\\\\',
    );
  });

  it('should keep whitespace outside of markers', () => {
    expect(
      convertTreeToMarkdown([
        paragraph(
          1,
          textNode(2, 'a'),
          textNode(3, ' bold ', TEXT_FORMAT_BOLD),
          textNode(4, 'b'),
          textNode(5, '  ', TEXT_FORMAT_ITALIC),
          textNode(6, 'c'),
        ),
      ]),
    ).toBe('a **bold** b  c');
  });

  it('should merge adjacent nodes with the same format', () => {
    expect(
      convertTreeToMarkdown([
        paragraph(
          1,
          textNode(2, 'ab', TEXT_FORMAT_BOLD),
          textNode(3, 'cd', TEXT_FORMAT_BOLD),
          textNode(4, 'ef', TEXT_FORMAT_ITALIC),
        ),
      ]),
    ).toBe('**abcd***ef*');
  });

  it('should keep emojis and skip suggestions', () => {
    expect(
      convertTreeToMarkdown([
        paragraph(
          1,
          textNode(2, 'a', TEXT_FORMAT_BOLD),
          new EmojiNode(3, '😀', renderEmoji),
          textNode(4, 'b', TEXT_FORMAT_BOLD),
          new GhostTextNode(5, 'ghost'),
          textNode(6, 'c', TEXT_FORMAT_BOLD),
        ),
        paragraph(7),
        paragraph(8, textNode(9, 'd', TEXT_FORMAT_ITALIC)),
      ]),
    ).toBe('**a**😀**bc**\n\n*d*');
  });
});
