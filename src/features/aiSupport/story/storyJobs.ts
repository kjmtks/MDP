import { t } from '../../../i18n';

/** A job to ask for (RunAiJobDialog shows `what`, then queues or runs it). */
export interface JobAsk { kind: string; title: string; what: string[]; params?: Record<string, unknown> }

/** The slide plan's AI jobs — asked from the Story panel's plan stage and from the Slide Plan
 *  panel (`planShort` = the steps the newest plan check found not fitting). */
export function planJobs(name: string, planShort: number): Record<'plan' | 'planFix' | 'planCheck' | 'planCheckChanged', JobAsk> {
  return {
    plan: {
      kind: 'storyPlan', title: t('Plan the slides: {name}', { name }),
      what: [
        t('Plans each step of {name}\'s route: how carefully its node is explained, how many slides it takes, its minutes and what is added (an exercise, a supplement, a quiz, a prediction) — from the tags, the audience and the folder\'s paradigms, within the deck\'s time.', { name }),
        t('Writes only the plans (@plan) — no slide content. Undo here takes them back.'),
      ],
    },
    planFix: {
      kind: 'storyPlan', title: t('Change the plan where it does not fit: {name}', { name }), params: { fix: true },
      what: [
        t('Changes the plans of the {n} steps the plan check found not fitting (and the time, if it was over or under), by its proposals, then checks the plan again.', { n: planShort }),
        t('Undo here takes the change back.'),
      ],
    },
    planCheck: {
      kind: 'planCheck', title: t('Check the slide plan: {name}', { name }),
      what: [
        t('An AI judges each step\'s plan of {name} — its care, its number of slides, its minutes, what is added — against the audience, the folder\'s paradigms and the deck\'s time, and proposes a plan where one does not fit.', { name }),
        t('Changes nothing: the verdicts show in the Slide Plan panel and on the steps here.'),
      ],
    },
    planCheckChanged: {
      kind: 'planCheck', title: t('Check the changed steps of the plan again: {name}', { name }), params: { onlyChanged: true },
      what: [
        t('Judges again only the steps of {name} whose plan or tags changed since the last plan check; the others keep their verdicts.', { name }),
        t('Changes nothing: the verdicts show in the Slide Plan panel and on the steps here.'),
      ],
    },
  };
}
