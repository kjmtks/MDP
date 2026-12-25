// A deck's text split into its blocks on `---` lines — fence- AND comment-aware, as the
// frontend slide parser splits it (splitMarkdownToBlocks). blocks[0] is the meta page;
// blocks[1..] are the slides. Shared by the MCP bridge, the story graph's endpoint
// (main.cjs storyCompute, server.cjs /api/story) and their tests.

// Track an unterminated HTML comment across lines (see the frontend parser): a
// multi-line `<!-- @note: … -->` may contain a bare `---`, which must NOT split.
function advanceComment(line, inComment) {
  let i = 0;
  while (i < line.length) {
    if (!inComment) {
      const open = line.indexOf('<!--', i);
      if (open === -1) break;
      inComment = true; i = open + 4;
    } else {
      const close = line.indexOf('-->', i);
      if (close === -1) return true;
      inComment = false; i = close + 3;
    }
  }
  return inComment;
}

function splitBlocks(md) {
  const lines = String(md).split(/\r?\n/);
  const blocks = [];
  let cur = [];
  let inCode = false;
  let inComment = false;
  for (const line of lines) {
    if (line.trim().startsWith('```')) inCode = !inCode;
    const sep = !inCode && !inComment && /^---$/.test(line.trim());
    if (!inCode) inComment = advanceComment(line, inComment);
    if (sep) { blocks.push(cur.join('\n')); cur = []; }
    else cur.push(line);
  }
  blocks.push(cur.join('\n'));
  return blocks;
}

// What only the presenter has — never seen or heard by the audience (2026-12-23): the
// speaker notes, the time budget, the anchor id, the plan's directives (whom a slide is
// for, with the satisfaction it aims at) and the story's marks (the design behind the
// slides). An audience persona reads a deck without them (read_deck view: "audience"), and
// a persona check counts a slide as changed only when what remains changed
// (app/personaChecks.cjs). `@presenter` (the cover's name) and `@timer` stay.
// (the name ends at a space, a colon or the comment's end — a module `@audience-poll` or
// `@timer` is not one of them)
const PRESENTER_ONLY_RE = /<!--[ \t]*@(?:note|time|id|audience|presenter-persona|paradigms?|personas|knowledge|story|step|beat|branch|tag|plan)(?=[\s:>]|-->)[\s\S]*?-->/g;

/** The deck (or one block) without what only the presenter has. Outside code fences only:
 *  a slide that SHOWS such a directive in a code block keeps it. */
function withoutPresenterParts(text) {
  const lines = String(text == null ? '' : text).split('\n');
  const out = [];
  let outside = [];
  let inCode = false;
  const flush = () => {
    if (outside.length) out.push(outside.join('\n').replace(PRESENTER_ONLY_RE, ''));
    outside = [];
  };
  for (const line of lines) {
    const fence = line.trim().startsWith('```');
    if (inCode) { out.push(line); if (fence) inCode = false; continue; }
    if (fence) { flush(); out.push(line); inCode = true; continue; }
    outside.push(line);
  }
  flush();
  return out.join('\n');
}

module.exports = { advanceComment, splitBlocks, withoutPresenterParts, PRESENTER_ONLY_RE };
