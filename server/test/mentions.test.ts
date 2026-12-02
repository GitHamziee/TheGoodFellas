import { describe, expect, it } from "vitest";
import { mentionedIds } from "../src/lib/mentions";

const members = [
  { id: "1", name: "Ali" },
  { id: "2", name: "Ali Khan" },
  { id: "3", name: "Sam (QA)" },
];

describe("mentionedIds", () => {
  it("prefers the longest matching name", () => {
    expect(mentionedIds("hi @ali khan", members)).toEqual(["2"]);
  });

  it("finds several, including names with punctuation", () => {
    expect(mentionedIds("@Ali, ask @Sam (QA).", members).sort()).toEqual(["1", "3"]);
  });

  it("ignores partial words and email addresses", () => {
    expect(mentionedIds("@Alison mail x@ali.com", members)).toEqual([]);
  });
});
