import { TextNodeDesc } from '../../types';
import { Node } from '../Node';
import {
  TEXT_FORMAT_BOLD,
  TEXT_FORMAT_ITALIC,
  TEXT_FORMAT_NONE,
  formatTypeToFlag,
  hasFormat,
  type TextFormatType,
} from './format';

class TextNode extends Node {
  private children: string | null = null;
  private format: number = TEXT_FORMAT_NONE;

  constructor(nodeIndex: number) {
    super(nodeIndex);
    this.type = 'text';
  }

  static fromDescriptor(desc: TextNodeDesc): TextNode {
    const node = new TextNode(desc.nodeIndex);
    if (desc.text != null) node.setChild(desc.text);
    node.setFormat(desc.format ?? TEXT_FORMAT_NONE);
    return node;
  }

  replaceText(text: string, startPosition: number, endPosition: number) {
    const currentText = this.children ?? '';
    this.children =
      currentText.substring(0, startPosition) +
      text +
      currentText.substring(endPosition);
  }

  insertText(text: string, place: number) {
    this.children =
      (this.children?.substring(0, place) ?? '') +
      text +
      (this.children?.substring(place) ?? '');
  }

  setChild(text: string) {
    this.children = text;
  }

  public getFormat(): number {
    return this.format;
  }

  public setFormat(format: number) {
    this.format = format;
  }

  public hasFormat(type: TextFormatType): boolean {
    return hasFormat(this.format, formatTypeToFlag(type));
  }

  public getKey(): string {
    return `p-${this.getIndex()}`;
  }

  public getChildren() {
    return this.children;
  }

  public getChildLength(): number {
    return this.children?.length ?? 0;
  }

  public clone(): TextNode {
    const textNode = new TextNode(this.nodeIndex);
    if (this.children != null) textNode.setChild(this.children);
    textNode.setFormat(this.format);
    return textNode;
  }

  render() {
    if (this.children == null) return <p></p>;
    const inner = this.children;
    const className = [
      'theodore_textNode',
      hasFormat(this.format, TEXT_FORMAT_BOLD) && 'theodore_bold',
      hasFormat(this.format, TEXT_FORMAT_ITALIC) && 'theodore_italic',
    ]
      .filter(Boolean)
      .join(' ');
    return (
      <span
        data-node-index={this.getIndex()}
        key={this.getKey()}
        className={className}
      >
        {inner}
      </span>
    );
  }

  public toDescriptor(): TextNodeDesc {
    return {
      type: 'text',
      text: this.children,
      nodeIndex: this.getIndex(),
      format: this.format,
    };
  }
}

export { TextNode };
