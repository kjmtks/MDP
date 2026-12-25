// The MCP tools of the review (app/review.cjs): a deck's findings, its snapshots and
// what changed since one, its flow. Made for a loop of AI sessions — an author, a
// reviewer reading as the students would, the author again — with the person
// reading the result in MDP:
//   get_review / add_review / resolve_review — the findings beside the deck
//   snapshot_deck / get_changes — the deck as it was, and what changed since
//   get_flow / write_flow — the deck's story in the old flow file's form (the story is in
//               the deck since MDP 1.6: app/story.cjs; these read and write it that way)
//   get_audience / write_audience — who the decks are for (`.mdp/audience/<name>.md`)
//   review_readiness — what a review of a deck needs, what is in place, what to do
// The bridge passes its helpers in (file access through .mdplink, the renderer
// relay, the per-path lock), so this file has no state of its own.

const review = require('./review.cjs');
const audience = require('./audience.cjs');
const personasLib = require('./personas.cjs');
const skills = require('./skills.cjs');
const { loopCommand } = require('./claudeReviewKit.cjs');
const story = require('./story.cjs');
const { createStoryService, targetKey } = require('./storyService.cjs');

const METHODS = new Set(['get_review', 'add_review', 'resolve_review', 'snapshot_deck', 'get_changes', 'get_flow', 'write_flow', 'get_audience', 'write_audience', 'review_readiness']);

function createReviewTools(h) {
  const { mdplink, vres, rly, withDeckLock, wsKeyOf, currentDeckText, writeDeckBack, assertUtf8Writable, splitBlocks, backupFiles, activeDeckPath, requireDeckPath, BOM, mdpChainDirs, applyExactEdits } = h;
  // A deck as its @personas is read (app/personas.cjs): its path and text (the editor's when open), or null.
  async function deckFor(baseDir, deckPath) {
    if (!deckPath) return null;
    try { const cur = await currentDeckText(baseDir, deckPath); return cur.missing ? null : { path: deckPath, text: cur.text }; } catch { return null; }
  }
  // the deck's story (app/storyService.cjs) — the same service as get_story
  const storyOf = (baseDir) => createStoryService({
    read: (rel) => mdplink.vfsReadText(vres(baseDir, rel)),
    write: (rel, text) => mdplink.vfsWrite(vres(baseDir, rel, 'w'), Buffer.from(text, 'utf-8')),
    remove: (rel) => mdplink.vfsRemove(vres(baseDir, rel, 'w')),
    key: (rel) => targetKey(vres(baseDir, rel)),
    // a graph in a git link is read only; the knowledge checks of a graph kept in git (a link's,
    // a clone's) are kept outside its repository
    readOnly: async (rel) => mdplink.readOnlyReasonOf(vres(baseDir, rel)),
    inGit: async (rel) => mdplink.gitRepoOfTarget(vres(baseDir, rel)),
    webUrl: async (rel) => mdplink.webUrlOf(vres(baseDir, rel)),
    checksPlace: (rel) => mdplink.kgChecksPlace(rel, (r) => vres(baseDir, r)),
    gitCommit: async (rel) => mdplink.gitCommitOf(vres(baseDir, rel)),
    list: async (rel) => mdplink.vfsList(vres(baseDir, rel)),
  });
  const kitStatus = typeof h.kitStatus === 'function' ? h.kitStatus : null;   // desktop only
  const noBom = (s) => { const t = String(s || ''); return t.startsWith(BOM) ? t.slice(1) : t; };
  const lockKey = (baseDir, kind, deckPath) => `${wsKeyOf(baseDir)}::${kind}::${deckPath}`;

  async function readReview(baseDir, deckPath) {
    try { return review.parseReview(noBom(await mdplink.vfsReadText(vres(baseDir, review.reviewPathFor(deckPath)))), deckPath); }
    catch { return review.emptyReview(deckPath); }
  }
  async function writeReview(baseDir, deckPath, file) {
    await mdplink.vfsWrite(vres(baseDir, review.reviewPathFor(deckPath), 'w'), Buffer.from(review.serializeReview(file), 'utf-8'));
  }
  // The open deck's Review panel reads it again (and the tree shows the files).
  const changed = (baseDir, deckPath) => {
    rly(baseDir, 'reviewChanged', { path: deckPath }, 5000).catch(() => rly(baseDir, 'refreshTree', { paths: [deckPath] }, 5000).catch(() => {}));
  };
  // The deck as it is NOW (the editor's text when open): its slides.
  async function deckOf(baseDir, deckPath, mustExist) {
    const cur = await currentDeckText(baseDir, deckPath);
    if (cur.missing && mustExist) throw new Error(`No deck at "${deckPath}".`);
    return { text: cur.text, facts: review.slideFacts(splitBlocks(cur.text)) };
  }
  const deckPathOf = async (p, baseDir) => (p.path ? requireDeckPath(p.path) : activeDeckPath(baseDir));
  // A snapshot's TEXT is kept under the workspace root's .mdp of the computer that took it,
  // while its entry is in the review file beside the deck — shared when the deck is behind
  // an SSH link. So another computer lists snapshots it does not have (2026-12-17: the
  // Changes tab showed "ENOENT … review-snapshots …" on the author's second PC).
  const ELSEWHERE = 'taken on another computer (a snapshot\'s text is kept on the computer that took it)';
  const snapshotsHere = (baseDir, file) => Promise.all(file.snapshots.map((s) => {
    try { return mdplink.vfsExists(vres(baseDir, s.path)).catch(() => false); } catch { return false; }
  }));
  async function snapshotList(baseDir, file) {
    const here = await snapshotsHere(baseDir, file);
    return file.snapshots.map(({ id, label, at, slides, by }, i) => ({ id, label, at, slides, by, ...(here[i] ? {} : { here: false }) }));
  }

  async function readFlow(baseDir, deckPath) {
    try { return noBom(await mdplink.vfsReadText(vres(baseDir, review.flowPathFor(deckPath)))).replace(/\r\n?/g, '\n'); }
    catch { return null; }
  }

  async function handle(method, p, baseDir) {
    switch (method) {
      case 'get_review': {
        const deckPath = await deckPathOf(p, baseDir);
        const [{ facts }, file] = await Promise.all([deckOf(baseDir, deckPath, true), readReview(baseDir, deckPath)]);
        const status = p.status || 'open';
        const items = review.listItems(file, facts, { status, ...(p.slide !== undefined ? { slide: Number(p.slide) } : {}) });
        return {
          path: deckPath, file: review.reviewPathFor(deckPath), counts: review.countItems(file), status, items,
          snapshots: await snapshotList(baseDir, file),
          note: 'A snapshot with `here: false` was taken on another computer — its text is kept there; get_changes compares with the ones on this computer. Each item: `slide` = where it is NOW (found again by the slide\'s @id / heading; `moved: true` = a guess), `page` = the number printed on it, `at` = what it points at (`target` as get_focus_targets names it, `quote` = words selected), `by` (human = the author of the deck, the person you work for — their comments come first), `kind` (comment / finding / question), `aspect` (clarity = will the students understand it, accuracy, effect = does it serve the lesson\'s goal, flow, style), `severity`, `rule: true` = the person wants this kept as a rule (record it in the folder\'s skill with patch_skill, then fix every slide of the same kind), `thread` = replies (the person\'s are `by: "human"` — follow them), `decision` = the PERSON\'s judgment of an AI\'s finding: "fix" = do it (right after their own comments), "later" = leave it open and untouched (not now), "skip" = will not fix — declined by the person (its reason in the thread; do not raise that kind again); no decision = not judged yet (`counts.toDecide`). After fixing, call resolve_review (resolved / declined with the reason / answered).',
        };
      }

      case 'add_review': {
        const deckPath = requireDeckPath(p.path);
        return withDeckLock(lockKey(baseDir, 'review', deckPath), async () => {
          const { facts } = await deckOf(baseDir, deckPath, true);
          const file = await readReview(baseDir, deckPath);
          const ids = review.addItems(file, p.items, facts, { by: p.by || 'reviewer', round: Number.isInteger(p.round) ? p.round : undefined, kind: p.kind });
          await writeReview(baseDir, deckPath, file);
          changed(baseDir, deckPath);
          return { path: deckPath, file: review.reviewPathFor(deckPath), added: ids, counts: review.countItems(file) };
        });
      }

      case 'resolve_review': {
        const deckPath = requireDeckPath(p.path);
        return withDeckLock(lockKey(baseDir, 'review', deckPath), async () => {
          // a judgment (fix / later / skip) is the person's: an AI records one only as
          // told by them (by: "human")
          if (Array.isArray(p.updates) && p.updates.some((u) => u && u.decision !== undefined) && p.by !== 'human') {
            throw new Error('A "decision" (fix / later / skip) is the person\'s judgment: pass it only when the person decided it, with by: "human". The reviser answers with status and reply.');
          }
          const file = await readReview(baseDir, deckPath);
          const r = review.updateItems(file, p.updates, p.by || 'author');
          if (r.done.length) { await writeReview(baseDir, deckPath, file); changed(baseDir, deckPath); }
          return { path: deckPath, updated: r.done, ...(r.unknown.length ? { unknown: r.unknown } : {}), counts: review.countItems(file) };
        });
      }

      case 'snapshot_deck': {
        const deckPath = requireDeckPath(p.path);
        return withDeckLock(lockKey(baseDir, 'review', deckPath), async () => {
          const { text, facts } = await deckOf(baseDir, deckPath, true);
          const id = review.newId('s');
          const dir = review.snapshotDirFor(deckPath);
          const rel = `${dir}/${id}.txt`;
          await mdplink.vfsMkdirp(vres(baseDir, dir, 'w'));
          await mdplink.vfsWrite(vres(baseDir, rel, 'w'), Buffer.from(text, 'utf-8'));
          const file = await readReview(baseDir, deckPath);
          const label = String(p.label || '').trim().slice(0, 120);
          const dropped = review.addSnapshot(file, { id, label, at: new Date().toISOString(), path: rel, slides: facts.length, by: String(p.by || 'author').slice(0, 60) });
          await writeReview(baseDir, deckPath, file);
          for (const d of dropped) mdplink.vfsRemove(vres(baseDir, d.path, 'w')).catch(() => {});
          changed(baseDir, deckPath);
          return {
            path: deckPath, snapshot: { id, label, slides: facts.length },
            note: 'The deck as it is now (the editor\'s text when open) is kept. get_changes compares the deck with the newest snapshot by default — a reviewer can then read only the slides that changed; the person sees them in MDP\'s Review panel (Changes) and can put a slide back.',
          };
        });
      }

      case 'get_changes': {
        const deckPath = await deckPathOf(p, baseDir);
        const file = await readReview(baseDir, deckPath);
        if (!file.snapshots.length) throw new Error('This deck has no snapshot yet — take one with snapshot_deck before it is revised.');
        const here = await snapshotsHere(baseDir, file);
        const avail = file.snapshots.filter((_, i) => here[i]);
        const takeHere = 'Take one on this computer with snapshot_deck before the deck is revised.';
        let since;
        if (p.since && p.since !== 'first') {
          since = file.snapshots.find((s) => s.id === p.since);
          if (!since) throw new Error(`No snapshot "${p.since}" — get_review lists them.`);
          if (!here[file.snapshots.indexOf(since)]) {
            throw new Error(`The snapshot "${since.id}" was ${ELSEWHERE}. ${avail.length ? `On this computer: ${avail.map((s) => `"${s.id}"`).join(', ')}.` : `None of this deck's snapshots is on this computer. ${takeHere}`}`);
          }
        } else {
          since = p.since === 'first' ? avail[0] : avail[avail.length - 1];
          if (!since) throw new Error(`This deck's snapshots were all ${ELSEWHERE}. ${takeHere}`);
        }
        let before;
        try { before = noBom(await mdplink.vfsReadText(vres(baseDir, since.path))); }
        catch { throw new Error(`The snapshot "${since.id}" file is gone (${since.path}).`); }
        const { text } = await deckOf(baseDir, deckPath, true);
        const r = review.deckChanges(splitBlocks(before), splitBlocks(text), { withDiff: p.diff !== false, context: 1 });
        // the default (newest / first) passed over snapshots this computer does not have
        const passed = p.since && p.since !== 'first' ? 0
          : p.since === 'first' ? file.snapshots.indexOf(since) : file.snapshots.length - 1 - file.snapshots.indexOf(since);
        return {
          path: deckPath, since: { id: since.id, label: since.label, at: since.at }, ...r,
          ...(passed ? { elsewhere: `${passed} ${p.since === 'first' ? 'older' : 'newer'} snapshot(s) were ${ELSEWHERE}; compared with the ${p.since === 'first' ? 'oldest' : 'newest'} one on this computer.` } : {}),
          note: '`slide` = the slide now, `oldSlide` = where it was in the snapshot. Slides are matched by @id, then by their text, by heading, then in order. `diff`: "-" = the snapshot\'s line, "+" = now, "  …" = lines left out.',
        };
      }

      case 'get_flow': {
        // The story in the old flow file's form (skills and agents written for it keep
        // working): rendered from the deck's @story / @step; a deck whose story is still in
        // its retired flow file → that file.
        const deckPath = await deckPathOf(p, baseDir);
        const deck = await deckOf(baseDir, deckPath, false);
        const model = story.parseDeckStory(deck.text);
        const has = !!(model.sheet || model.marks.length || model.branches.length);
        if (has) {
          const v = await storyOf(baseDir).summary(deckPath, { deckText: deck.text, legacy: false });
          return {
            path: deckPath, exists: true, inDeck: true, content: story.renderFlow(deck.text),
            steps: v.steps.map((b) => ({ n: b.n, node: b.key.startsWith('#') ? `${b.key.replace(/~\d+$/, '')}${b.label && b.label !== b.key ? ` = ${b.label}` : ''}` : b.label, slides: b.from === b.to ? [b.from] : [b.from, b.to] })),
            check: v.check,
            note: 'The story is IN the deck (@story / @step — get_story, patch_story); this is it in the old flow file\'s form. write_flow with this text (or edits on it) rewrites the deck\'s story.',
          };
        }
        const flowText = await readFlow(baseDir, deckPath);
        if (flowText != null) {
          return {
            path: deckPath, exists: true, inDeck: false, flow: review.flowPathFor(deckPath), content: flowText,
            note: `This deck's story is still in its old flow file. Move it into the deck: patch_story {"path": ${JSON.stringify(deckPath)}, "ops": [{"op": "importFlow"}]}.`,
          };
        }
        const title = ((/<!--\s*@title\s+([\s\S]*?)\s*-->/.exec(splitBlocks(deck.text)[0] || '') || [])[1] || '').trim();
        return {
          path: deckPath, exists: false, template: review.flowTemplate(title),
          note: 'No story yet. Build it with patch_story (get_story gives the notation) — or write_flow with this template filled in: each step becomes @step marks in the deck, one per node its 知識 names (a step naming no slide gets a new slide), its other fields go into the story sheet. A step whose audience\'s question you cannot write is a flat one: rethink it before writing slides.',
        };
      }

      case 'write_flow': {
        // The whole text (`content`), or exact replacements in get_flow's text (`edits`) —
        // either way it becomes the deck's @story / @step / @branch (the story is replaced).
        const deckPath = requireDeckPath(p.path);
        const hasContent = typeof p.content === 'string' && !!p.content.trim();
        const hasEdits = Array.isArray(p.edits) && p.edits.length > 0;
        if (hasContent === hasEdits) throw new Error('Give "content" (the whole flow text, Markdown) or "edits" ([{old_str, new_str, all?}] in get_flow\'s text) — one of the two.');
        return withDeckLock(`${wsKeyOf(baseDir)}\u0000${deckPath}`, async () => {
          const cur = await currentDeckText(baseDir, deckPath);
          if (cur.missing) throw new Error(`No deck "${deckPath}" — write the deck first (write_deck), then its story.`);
          assertUtf8Writable(cur, deckPath);
          const text = String(cur.text).replace(/\r\n?/g, '\n');
          const model = story.parseDeckStory(text);
          const has = !!(model.sheet || model.marks.length || model.branches.length);
          let flowText;
          let replaced;
          if (hasEdits) {
            const base = has ? story.renderFlow(text) : await readFlow(baseDir, deckPath);
            if (base == null) throw new Error('The deck has no story yet — write it whole with "content" (get_flow gives the template).');
            const edits = p.edits.map((ed) => ({ ...ed, old_str: String((ed && ed.old_str) ?? '').replace(/\r\n?/g, '\n'), new_str: String((ed && ed.new_str) ?? '').replace(/\r\n?/g, '\n') }));
            ({ text: flowText, replaced } = applyExactEdits(base, edits, 'the flow text'));
          } else flowText = p.content.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
          const r = story.importFlow(text, flowText, { replace: true });
          if (r.text === text) return { path: deckPath, changed: false, note: 'No change — the deck\'s story already says that.' };
          const res = await writeDeckBack(baseDir, deckPath, r.text, cur.open, cur);
          changed(baseDir, deckPath);
          const svc = storyOf(baseDir);
          const v = await svc.summary(deckPath, { deckText: r.text, legacy: false });
          // the retired flow file goes to the backups once the deck on disk holds the story
          let flowFile;
          if (await readFlow(baseDir, deckPath) != null) {
            if (cur.open) flowFile = `kept until the deck is saved: save_deck, then patch_story {"path": ${JSON.stringify(deckPath)}, "retireFlow": true}`;
            else { const d = await svc.retireFlow(deckPath).catch((e) => ({ retired: false, error: e.message })); flowFile = d.retired ? `moved to ${d.movedTo}` : `kept (${d.error || d.note})`; }
          }
          return {
            path: deckPath, changed: true, ...res, imported: r.report, check: v.check,
            ...(replaced != null ? { replaced } : {}), ...(flowFile ? { flowFile } : {}),
            note: 'Written into the deck as @story / @step / @branch (get_story shows them; patch_story edits one step without rewriting the rest).',
          };
        });
      }

      case 'get_audience': {
        const deckPath = p.deck ? requireDeckPath(p.deck) : await activeDeckPath(baseDir).catch(() => '');
        const chain = await mdpChainDirs(baseDir, deckPath);
        const list = await audience.listAudience(chain, (rel) => vres(baseDir, rel), mdplink, await deckFor(baseDir, deckPath));
        if (p.name) {
          const one = audience.findAudience(list, p.name);
          if (!one) throw new Error(`No persona "${p.name}" for this folder${list.length ? ` (there are: ${list.map((x) => x.name).join(', ')})` : ''}.`);
          return { deck: deckPath || null, name: one.name, description: one.description, ...(one.primary ? { primary: true } : {}), from: one.from || one.configDir, ...(one.source ? { source: one.source } : {}), path: one.path, ...(one.readOnly ? { readOnly: one.readOnly } : {}), ...(one.problem ? { problem: one.problem } : {}), text: one.body };
        }
        if (!list.length) {
          return {
            deck: deckPath || null, personas: [], template: audience.audienceTemplate('学部2年'),
            note: 'No persona for this folder (nor its parents). Ask the person who the decks are for — or draft one from the course\'s skill and the decks, show it to them — and write it with write_audience. Without one, a reviewer only guesses who the students are.',
          };
        }
        return {
          deck: deckPath || null, from: list[0].from, personas: audience.describeAudience(list),
          note: list[0].from === 'deck'
            ? 'The audience this deck is for — the audience personas its meta page names with @personas (persona files, or folders of them). Write every slide and script FOR them; a reviewer reads the deck as each of them would (primary first) and names the persona in `by` ("reviewer:<name>").'
            : 'The audience the decks of this folder are for — the personas of the nearest .mdp that has any (its parents\' are not added; a deck naming persona files with @personas gets those instead). Write every slide and script FOR them; a reviewer reads the deck as each of them would (primary first) and names the persona in `by` ("reviewer:<name>").',
        };
      }

      case 'write_audience': {
        const name = String(p.name || '').trim().replace(/\.persona\.md$/i, '').replace(/\.md$/i, '');
        if (!audience.NAME_RE.test(name)) throw new Error('"name": letters, digits, - _ . (e.g. "学部2年", "struggling-student").');
        if (typeof p.content !== 'string' || !p.content.trim()) throw new Error('"content" is required (the persona file, Markdown with a frontmatter `summary`; get_audience gives the template).');
        // Read as the readers will: a second frontmatter block would hide its fields.
        const fm = skills.parseFrontmatter(p.content);
        if (fm.stray) throw new Error(`The persona's ${skills.strayProblem(fm.stray)}. Nothing was written.`);
        const said = personasLib.kindWord(fm.data.kind);
        if (fm.data.kind && said !== 'audience') throw new Error(`The content says kind: ${fm.data.kind} — write_audience writes audience personas (write_persona {kind: "presenter"} for a presenter).`);
        const deckPath = p.deck ? requireDeckPath(p.deck) : await activeDeckPath(baseDir).catch(() => '');
        let rel = null;
        let cdir;
        if (typeof p.dir === 'string') {
          const d = requireDeckPath(`${p.dir.replace(/\/+$/, '')}/x`).replace(/\/?x$/, '');
          cdir = d ? `${d}/.mdp` : '.mdp';
        } else {
          // Replace the persona where it is (unless it is read only, or in the old audience/);
          // else join the audience in effect (where it lives), else the deck's nearest .mdp.
          const chain = await mdpChainDirs(baseDir, deckPath);
          const list = await audience.listAudience(chain, (x) => vres(baseDir, x), mdplink, await deckFor(baseDir, deckPath));
          const found = audience.findAudience(list, name);
          if (found && !found.readOnly && found.layout !== 'legacy') rel = found.path;
          const home = list.find((x) => x.configDir);
          cdir = home ? home.configDir : (chain[chain.length - 1] || '.mdp');
        }
        if (!rel) rel = `${cdir}/${personasLib.PERSONAS_DIR}/${name}.persona.md`;   // a persona file (app/personas.cjs) since 2026-12-25
        // a persona file says its kind
        let content = p.content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
        if (personasLib.PERSONA_FILE_RE.test(rel) && !said) content = personasLib.setPersonaFields(content, { kind: 'audience' });
        const ro = await mdplink.readOnlyReason(baseDir, rel).catch(() => null);
        if (ro) throw Object.assign(new Error(`${rel} is ${ro}: MDP reads it but never changes it — give \`dir\` (a folder of this workspace) to write the persona there instead.`), { code: 'READ_ONLY' });
        return withDeckLock(lockKey(baseDir, 'audience', rel), async () => {
          let exists = false;
          try { await mdplink.vfsReadText(vres(baseDir, rel)); exists = true; } catch { /* new */ }
          // Written at once (an MCP tool never waits for the person); the previous
          // version is backed up.
          const backups = exists ? await backupFiles(baseDir, [rel]) : [];
          await mdplink.vfsWrite(vres(baseDir, rel, 'w'), Buffer.from(content, 'utf-8'));
          rly(baseDir, 'refreshTree', { paths: [rel] }, 5000).catch(() => {});
          const data = skills.parseFrontmatter(content).data;
          return {
            path: rel, [exists ? 'updated' : 'created']: true, ...(backups.length ? { backup: backups[0] } : {}),
            ...(data.summary || data.description ? {} : { warning: 'No frontmatter `summary` (one line: who this is) — get_audience lists the personas by it.' }),
            note: 'A persona in a folder\'s .mdp makes the audience there that folder\'s own: personas of the folders above no longer apply beneath it (a deck that names persona files with @personas uses those).',
          };
        });
      }

      case 'review_readiness': {
        const deckPath = await deckPathOf(p, baseDir);
        const { facts } = await deckOf(baseDir, deckPath, true);
        const chain = await mdpChainDirs(baseDir, deckPath);
        const res = (rel) => vres(baseDir, rel);
        const [file, storySum, personas, skillList] = await Promise.all([
          readReview(baseDir, deckPath), storyOf(baseDir).summary(deckPath, { deckText: await currentDeckText(baseDir, deckPath).then((c) => (c.missing ? null : c.text)) }).catch(() => null),
          deckFor(baseDir, deckPath).then((d) => audience.listAudience(chain, res, mdplink, d)).catch(() => []),
          Promise.all([skills.listSkills(chain, res, mdplink).catch(() => []), skills.listGuides(chain, res, mdplink, { sub: skills.PARADIGM_DIR, file: skills.PARADIGM_FILE }).catch(() => [])]).then(([a, b]) => [...a, ...b]),
        ]);
        const kit = kitStatus ? (() => { try { return kitStatus(); } catch { return null; } })() : null;
        const here = await snapshotsHere(baseDir, file);   // the newest one THIS computer has
        const lastHere = file.snapshots.filter((_, i) => here[i]).pop() || null;
        const { checks, canStart } = review.readinessChecks({
          personas: personas.map((x) => ({ name: x.name, primary: !!x.primary, configDir: x.configDir || '@personas' })),
          skills: skillList.map((x) => x.name), story: storySum ? storySum.check : null, lastSnapshot: lastHere, kit,
        });
        const counts = review.countItems(file);
        return {
          path: deckPath, slides: facts.length, canStart, checks, command: loopCommand(deckPath),
          ...(counts.total ? { review: counts } : {}),
          note: `To review this deck with AI subagents, the person types the command in Claude Code (a session where the MDP tools are connected): the loop reviews (mdp-lecture-reviewer), revises (mdp-lecture-reviser) and repeats, then reports. Items marked fix "loop" are done by the loop itself; "you" needs the person; "optional" helps but is not needed.${canStart ? '' : ' It cannot start until the "you" items are done.'}`,
        };
      }

      default:
        throw new Error(`Unknown review method ${method}`);
    }
  }

  /** For bootstrap: the audience of a chain (and of the deck's @personas, when given), as an index. */
  async function audienceIndex(baseDir, chain, deckPath) {
    const list = await audience.listAudience(chain, (rel) => vres(baseDir, rel), mdplink, deckPath ? await deckFor(baseDir, deckPath) : null).catch(() => []);
    return list.map((x) => ({ name: x.name, ...(x.description ? { description: x.description } : {}), ...(x.primary ? { primary: true } : {}), from: x.from }));
  }

  /** For check_deck: the deck's open findings and its story's check (null = none). */
  async function summary(baseDir, deckPath, text) {
    const [file, sum] = await Promise.all([readReview(baseDir, deckPath), storyOf(baseDir).summary(deckPath, { deckText: text }).catch(() => null)]);
    const counts = review.countItems(file);
    const st = sum && (sum.check.steps || sum.check.legacyFlow) ? sum.check : null;
    if (!counts.total && !st) return null;
    return { ...(counts.total ? { review: counts } : {}), ...(st ? { story: { ...st, note: st.legacyFlow && !st.steps ? 'The story is still in the old flow file: patch_story importFlow moves it in.' : st.oldBeats ? 'The story is in the old @beat form: patch_story convertBeats rewrites it as steps.' : 'get_story / analyze_story for the findings.' } } : {}) };
  }

  return { handles: (m) => METHODS.has(m), handle, summary, audienceIndex };
}

module.exports = { createReviewTools, REVIEW_METHODS: METHODS };
