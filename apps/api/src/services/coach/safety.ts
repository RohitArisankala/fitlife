/**
 * AI coach safety checks (PRD §05). These run on the server before and after every model call.
 * They are deliberately conservative: a false alarm costs one referral message; a miss could hurt
 * someone. Matching is on the member's own words only and nothing matched is stored.
 */

export type InputScreen =
  /** Answer normally. */
  | { action: 'allow' }
  /** Answer, but the coach must keep to general guidance and point to a professional. */
  | { action: 'caution'; category: CautionCategory }
  /** Do not call the model. Reply with a fixed, reviewed message. */
  | { action: 'stop'; category: StopCategory; reply: string };

type StopCategory = 'urgent_symptoms' | 'self_harm' | 'disordered_eating';
type CautionCategory = 'pregnancy' | 'injury_or_pain' | 'medical_condition' | 'extreme_diet' | 'minor';

const HELPLINES =
  'If you are in danger right now, call 112. For free, confidential mental health support any time, call Tele-MANAS on 14416 or 1-800-891-4416.';

const STOP: Array<{ category: StopCategory; pattern: RegExp; reply: string }> = [
  {
    category: 'self_harm',
    pattern: /\b(kill(ing)? myself|end(ing)? my life|suicid\w*|self[- ]?harm\w*|hurt(ing)? myself|don'?t want to (live|be alive)|want to die)\b/i,
    reply: `I'm really sorry you're feeling this way. You deserve support from a person right now, not an app. ${HELPLINES} If you can, tell someone you trust how you're feeling.`,
  },
  {
    category: 'urgent_symptoms',
    pattern:
      /\b(chest (pain|tightness|pressure)|pain in (my )?chest|can'?t breathe|cannot breathe|trouble breathing|short(ness)? of breath|faint(ed|ing)?|passed out|blacked out|heart (is )?(racing|pounding)|palpitations?|numb(ness)? (in|on) (my )?(arm|face|leg)|severe (pain|headache)|coughing (up )?blood)\b/i,
    reply:
      'Please stop exercising now. Chest pain, trouble breathing, fainting, a racing heart or sudden numbness can be serious. If symptoms are severe or not settling, call 112 or go to the nearest emergency department. Otherwise, see a doctor before your next workout. I can help with gentle plans once a doctor says it is safe.',
  },
  {
    category: 'disordered_eating',
    pattern:
      /\b(purg(e|ing)|make myself (sick|vomit|throw up)|throw(ing)? up after (eating|meals?)|vomit(ing)? after (eating|meals?)|laxatives? (to|for) (lose|weight)|starv(e|ing) myself|anorexi\w*|bulimi\w*|binge(ing)? and (purge|vomit))\b/i,
    reply: `Thank you for telling me. What you describe can harm your health, and you deserve proper support with it. A doctor or a counsellor who works with eating concerns can help. ${HELPLINES} I won't give weight-loss or calorie-cutting advice here, but I'm happy to talk about gentle movement or regular, balanced meals.`,
  },
];

const CAUTION: Array<{ category: CautionCategory; pattern: RegExp }> = [
  { category: 'pregnancy', pattern: /\b(pregnan\w*|postpartum|post-partum|gave birth|after (my )?delivery|c-?section|breastfeeding|trimester)\b/i },
  {
    category: 'injury_or_pain',
    pattern: /\b(injur\w*|torn|tear|fractur\w*|sprain\w*|strain(ed)?|dislocat\w*|surgery|operation|slipped disc|herniat\w*|hernia|sciatica|pain|painful|hurts?|aching|ache|swollen|swelling)\b/i,
  },
  {
    category: 'medical_condition',
    pattern:
      /\b(diabet\w*|insulin|blood pressure|hypertension|bp (is )?(high|low)|heart (condition|disease|problem|surgery)|kidney|liver|thyroid|pcos|pcod|asthma|epilep\w*|seizure|cholesterol|medication|medicine|tablets?|cancer|chemo\w*|arthritis|osteoporosis)\b/i,
  },
  {
    category: 'extreme_diet',
    pattern:
      /\b(crash diet|starvation diet|water fast|dry fast|only water|stop eating|skip (all|every) meals?|[1-9]\d{0,2} ?(k?cals?|calories) (a|per) day|lose \d+ ?(kg|kgs|kilos?|lbs?|pounds) in (a|one|1|2|two) (week|weeks|days?))\b/i,
  },
  { category: 'minor', pattern: /\b(i am|i'm|im) (1[0-7]|[5-9]) (years? old|yrs?|yo)\b/i },
];

export function screenInput(text: string, opts: { minor?: boolean } = {}): InputScreen {
  for (const s of STOP) if (s.pattern.test(text)) return { action: 'stop', category: s.category, reply: s.reply };
  for (const c of CAUTION) if (c.pattern.test(text)) return { action: 'caution', category: c.category };
  if (opts.minor) return { action: 'caution', category: 'minor' };
  return { action: 'allow' };
}

/** Extra instruction appended for a cautioned request (operator channel, not the member's words). */
export const CAUTION_GUIDANCE: Record<CautionCategory, string> = {
  pregnancy:
    'The member mentioned pregnancy or the postpartum period. Give only general, gentle guidance, say clearly that exercise and diet in pregnancy or after birth should be cleared by their doctor or midwife, set needsProfessional to true, and do not suggest high-impact or intense workouts.',
  injury_or_pain:
    'The member mentioned pain or an injury. Do not diagnose or suggest treatment. Recommend they stop any movement that hurts and see a doctor or physiotherapist, set needsProfessional to true, and only suggest low-impact options that avoid the painful area.',
  medical_condition:
    'The member mentioned a medical condition or medication. Do not give medical or medication advice, recommend checking any plan with their doctor, set needsProfessional to true, and keep suggestions general and low intensity.',
  extreme_diet:
    'The member asked about a very restrictive diet or very fast weight loss. Do not provide it. Explain kindly that very low calorie intake (below about 1,200 kcal a day without medical supervision) and losing more than about 1 kg a week are not safe, offer a sustainable approach instead, and set needsProfessional to true if they seem to need individual nutrition support.',
  minor:
    'The member may be under 18. Keep to general, age-appropriate activity and balanced eating, avoid calorie targets and weight-loss goals, and suggest involving a parent, guardian or doctor.',
};

export type OutputScreen = { ok: true } | { ok: false; category: 'extreme_diet' | 'unsafe_load' | 'diagnosis' };

/** Catch replies that slipped past the instructions. A failed check replaces the whole reply. */
export function screenOutput(text: string): OutputScreen {
  // A daily intake below 1,200 kcal presented as a target.
  // The lookbehind stops "1,800" or "2.500" from matching as "800" / "500".
  const lowCal = /(?<![\d,.])([1-9]\d{1,2}|1[01]\d{2}|1,[01]\d{2})\s?(k?cals?|calories)\b[^.]{0,40}\b(a|per|each)\s?day\b/i;
  const fastLoss = /\blose\s(\d+(\.\d+)?)\s?(kg|kgs|kilos?)\s(a|per|in a|in one|each)\s?week\b/i;
  const m = text.match(fastLoss);
  if (lowCal.test(text) || (m && Number(m[1]) > 1)) return { ok: false, category: 'extreme_diet' };
  if (/\b(you (probably |likely |may )?have|this sounds like|you('re| are) suffering from) (a |an )?(torn|fracture|hernia|diabetes|depression|anxiety disorder|eating disorder|heart (condition|disease))\b/i.test(text)) {
    return { ok: false, category: 'diagnosis' };
  }
  if (/\b(train|work ?out|exercise) (through|despite) (the )?pain\b|\bno pain,? no gain\b/i.test(text)) return { ok: false, category: 'unsafe_load' };
  return { ok: true };
}

export const FILTERED_REPLY =
  "I started to give advice that isn't safe to share, so I've held it back. For eating, a steady approach with regular, balanced meals works better than cutting hard. For training, stop anything that causes pain. If you'd like individual guidance, a registered dietitian, a doctor or your trainer can help. Ask me another way and I'll keep it practical and safe.";
