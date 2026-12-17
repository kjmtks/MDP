---
name: mdp-ai-job
description: Do the AI jobs the person queued in MDP (a story graph to build, slides to reorganize to the story, a story to improve, a persona's icon to draw, a persona check …) through MDP's MCP tools, one after another, and leave a summary for the person in MDP's AI Jobs panel. This skill holds only the procedure; each job's own steps come from start_ai_job, and what is good comes from the deck folder's slide skills and paradigms. Use when the person says "MDP の保留中の作業を実行して", "do MDP's pending jobs", "run the AI jobs", or names one job by its id.
---

# MDP AI jobs

The person asked MDP for work that an AI does: they pressed a button in one of MDP's AI panels, confirmed, and the job waits in MDP's **AI Jobs** panel. You do it with MDP's MCP tools and they follow it there. **No AI API is used**; MDP never runs anything itself unless the person turned on claude -p.

**The policy is not in this kit.** Each job's procedure comes from MDP (`start_ai_job` returns it); what makes a story, a slide or a check good comes from the deck folder's slide skills and paradigms (`bootstrap`, `get_skill`, `get_paradigm`). Where this skill and those disagree, they win.

## Steps
1. **`get_ai_jobs`** with `status: "queued"`. Nothing queued → tell the person and stop. If the tool does not exist, the MDP running is older than its AI jobs: tell the person to install the new MDP, and stop. If MDP does not answer, tell them to start it (and to turn on Settings → MCP).
2. Take the jobs **oldest first**, one at a time (the person may have named one: do only that one).
3. For each: **`start_ai_job {id}`** — it claims the job and returns `instructions`. Follow them exactly, with MDP's tools only.
   - Say what you are doing with **`update_ai_job {id, note}`** at each step (one short line, in the job's language), and `progress {done, total}` when you know the count.
   - An error saying the job was **cancelled**: the person stopped it — stop at once, write nothing more for it.
   - Decide what you can yourself and say in the summary what you decided and why. Ask the person only when the job cannot go on without a decision that is theirs — one short question.
   - A job whose instructions name a subagent (a persona check: `mdp-audience-persona`, `mdp-presenter-coach`) runs one per persona when you have it, all at once if you can; without it, do that part yourself as the instructions say.
4. End each job with **`finish_ai_job {id, summary}`**: 2–8 lines for the person — what you did, what you found, what is left for them. If you could not do it, `status: "failed"` with the reason.
5. When all are done, tell the person in a few lines which jobs you did and where to look (AI Jobs panel; Review → Changes for a reorganized deck; the Story panel for a story).

## Rules
- Write the person's decks only through MDP's tools (`patch_deck`, `replace_slide`, `patch_story` …) and save with `save_deck` at the end of a job that changed a deck — never ask the person to save.
- One job at a time: never start the next before the last is finished.
- Work you start on your own for the person in MDP can be recorded the same way: `start_ai_job {kind, path}` → … → `finish_ai_job`.
