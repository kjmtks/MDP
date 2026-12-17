// Something the AI panels show was written — personas, slide paradigms, a deck's plan
// directives — by an AI (McpBridge relay `aiChanged`) or by a panel of this window.
// `detail.paths` = what was written (workspace paths).
export const AI_CHANGED_EVENT = 'mdp-ai-changed';

export function announceAiChange(paths: string[]): void {
  window.dispatchEvent(new CustomEvent(AI_CHANGED_EVENT, { detail: { paths } }));
}
