// The words CodeMirror itself shows (the search panel, folding, screen-reader announcements),
// in the UI language. CodeMirror looks them up through the `phrases` facet; English needs none.
import { EditorState, type Extension } from '@codemirror/state';
import type { Lang } from './index';

const JA: Record<string, string> = {
  // @codemirror/search: the panel (Ctrl+F) and Go to line (Ctrl+Alt+G)
  Find: '検索',
  Replace: '置換',
  next: '次へ',
  previous: '前へ',
  all: 'すべて',
  'match case': '大文字と小文字を区別',
  regexp: '正規表現',
  'by word': '単語単位',
  replace: '置換',
  'replace all': 'すべて置換',
  close: '閉じる',
  'Go to line': '移動先の行',
  go: '移動',
  // announcements for screen readers
  'current match': '現在の一致',
  'on line': '行',
  'replaced $ matches': '$ 件を置換しました',
  'replaced match on line $': '$ 行目の一致を置換しました',
  // @codemirror/language: folding
  'folded code': '折りたたまれたコード',
  unfold: '展開',
  'Fold line': 'この行を折りたたむ',
  'Unfold line': 'この行を展開',
  'Folded lines': '行を折りたたみました',
  'Unfolded lines': '行を展開しました',
  to: '〜',
  // @codemirror/view, autocomplete, commands, lint
  'Control character': '制御文字',
  Completions: '補完の候補',
  'Selection deleted': '選択範囲を削除しました',
  Diagnostics: '診断',
  'No diagnostics': '診断はありません',
};

const none: Extension = [];
const ja: Extension = EditorState.phrases.of(JA);

/** The phrases extension for a UI language (put it into the editor's extensions, keyed by the language). */
export function codemirrorPhrases(lang: Lang): Extension {
  return lang === 'ja' ? ja : none;
}
