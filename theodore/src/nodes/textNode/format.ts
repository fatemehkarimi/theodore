export type TextFormatType = 'bold' | 'italic';

export type TextFormatState = {
  bold: boolean;
  italic: boolean;
};

const TEXT_FORMAT_NONE = 0;
const TEXT_FORMAT_BOLD = 1;
const TEXT_FORMAT_ITALIC = 1 << 1;

const formatTypeToFlag = (type: TextFormatType): number => {
  switch (type) {
    case 'bold':
      return TEXT_FORMAT_BOLD;
    case 'italic':
      return TEXT_FORMAT_ITALIC;
  }
};

const hasFormat = (format: number, flag: number) => (format & flag) != 0;

const toggleFormatFlag = (format: number, flag: number, on: boolean) =>
  on ? format | flag : format & ~flag;

const formatToState = (format: number): TextFormatState => ({
  bold: hasFormat(format, TEXT_FORMAT_BOLD),
  italic: hasFormat(format, TEXT_FORMAT_ITALIC),
});

export {
  TEXT_FORMAT_NONE,
  TEXT_FORMAT_BOLD,
  TEXT_FORMAT_ITALIC,
  formatTypeToFlag,
  hasFormat,
  toggleFormatFlag,
  formatToState,
};
