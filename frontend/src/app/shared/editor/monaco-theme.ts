import type * as Monaco from 'monaco-editor';

export const MONACO_DARK = 'mcpforge-dark';
export const MONACO_LIGHT = 'mcpforge-light';

export function defineMonacoThemes(monaco: typeof Monaco): void {
  monaco.editor.defineTheme(MONACO_DARK, {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '6b6b76', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'c4a7ff' },
      { token: 'string', foreground: 'a5d6a7' },
      { token: 'string.key.json', foreground: '9cdcfe' },
      { token: 'string.value.json', foreground: 'a5d6a7' },
      { token: 'type', foreground: '9cdcfe' },
      { token: 'number', foreground: 'f7c27a' },
      { token: 'delimiter', foreground: '8b8b95' },
    ],
    colors: {
      'editor.background': '#0d0d10',
      'editor.foreground': '#e4e4e7',
      'editorLineNumber.foreground': '#4b4b55',
      'editorLineNumber.activeForeground': '#a1a1aa',
      'editor.lineHighlightBackground': '#ffffff08',
      'editor.lineHighlightBorder': '#00000000',
      'editorCursor.foreground': '#a99ff8',
      'editor.selectionBackground': '#7c6cf247',
      'editor.inactiveSelectionBackground': '#7c6cf226',
      'editorIndentGuide.background1': '#ffffff0d',
      'editorIndentGuide.activeBackground1': '#ffffff24',
      'editorWidget.background': '#141417',
      'editorWidget.border': '#303036',
      'editorSuggestWidget.background': '#141417',
      'editorSuggestWidget.border': '#303036',
      'editorSuggestWidget.selectedBackground': '#7c6cf233',
      'editorHoverWidget.background': '#141417',
      'editorHoverWidget.border': '#303036',
      'scrollbarSlider.background': '#ffffff14',
      'scrollbarSlider.hoverBackground': '#ffffff24',
      'diffEditor.insertedTextBackground': '#34d39922',
      'diffEditor.removedTextBackground': '#fb718522',
      'diffEditor.insertedLineBackground': '#34d39914',
      'diffEditor.removedLineBackground': '#fb718514',
      focusBorder: '#7c6cf280',
    },
  });
  monaco.editor.defineTheme(MONACO_LIGHT, {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '8b8b95', fontStyle: 'italic' },
      { token: 'keyword', foreground: '6f2fd0' },
      { token: 'string', foreground: '1b7a35' },
      { token: 'string.key.json', foreground: '0451a5' },
      { token: 'type', foreground: '0451a5' },
      { token: 'number', foreground: 'a35200' },
    ],
    colors: {
      'editor.background': '#f7f7f8',
      'editor.foreground': '#18181b',
      'editorLineNumber.foreground': '#a1a1aa',
      'editorLineNumber.activeForeground': '#52525b',
      'editor.lineHighlightBackground': '#0000000a',
      'editor.lineHighlightBorder': '#00000000',
      'editorCursor.foreground': '#6656e6',
      'editor.selectionBackground': '#6656e633',
      'editorWidget.background': '#ffffff',
      'editorWidget.border': '#d4d4d8',
      'editorSuggestWidget.selectedBackground': '#6656e622',
      focusBorder: '#6656e680',
    },
  });
}
