import { pinyin } from "pinyin-pro";

export interface PinyinSearchTerms {
  readonly full: string;
  readonly initial: string;
}

export function createPinyinSearchTerms(name: string): PinyinSearchTerms {
  return {
    full: pinyin(name, { toneType: "none", separator: "" }),
    initial: pinyin(name, { pattern: "first", toneType: "none", separator: "" }),
  };
}
