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

module.exports = { advanceComment, splitBlocks };
