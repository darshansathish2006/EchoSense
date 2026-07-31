/**
 * The manual.
 *
 * Every screen, every measurement, every number — what it is, how it is
 * produced, and what it can and cannot tell you. Two audiences share the page
 * and it is honest with both: patients get plain language, clinicians get the
 * method, the cut-point and the guideline it comes from.
 *
 * Written here rather than in a README because the person who needs it is inside
 * the app, not in the repository.
 */

import { useState } from "react";
import { Link } from "react-router-dom";
import { Chip, Disclosure, Panel } from "../components/ui";
import {
  IconAlert,
  IconCalendar,
  IconChart,
  IconChat,
  IconClipboard,
  IconEar,
  IconShield,
  IconSpark,
  IconTrend,
  IconUser,
  IconWave,
} from "../components/icons";

type Audience = "patient" | "clinician";

interface Entry {
  /** Plain-language summary — always shown. */
  what: string;
  /** How it works. Shown to both, but written for the curious. */
  how?: string;
  /** Method detail, cut-points, guideline basis. Clinician view only. */
  clinical?: string;
  /** Honest limitation. Always shown, never hidden behind a disclosure. */
  limit?: string;
}

interface Section {
  id: string;
  icon: typeof IconEar;
  title: string;
  route?: string;
  audience: Audience | "both";
  intro: string;
  entries: { label: string; entry: Entry }[];
}

const SECTIONS: Section[] = [
  /* ===================================================== getting started === */
  {
    id: "start",
    icon: IconClipboard,
    title: "Where to start",
    audience: "both",
    intro:
      "Everything in the platform is derived from one assessment. Until that is done, most screens have nothing to show.",
    entries: [
      {
        label: "The order to do things in",
        entry: {
          what: "Assessment first, then your therapy plan appears automatically. After that, log a line in the diary each day. Support chat and the 3D ear model are there whenever you want them.",
          how: "Finishing an assessment triggers a single pipeline: instruments are scored, red flags are screened, the models predict, and a therapy prescription is generated and stored. Everything else reads from that.",
        },
      },
      {
        label: "Getting around",
        entry: {
          what: "Everything is in the rail down the left: Overview, Assessment, Therapy, Diary, Support, Your ear, Results and this Guide. On a narrow screen the rail becomes a row of icons across the top.",
          how: "The theme switch and the ? that replays the tour for the current screen sit in the bar along the top. Both themes are fully supported — nothing is hidden or unreadable in either.",
          clinical:
            "Clinicians see Caseload, Model card and Guide. Opening a patient from the caseload scopes the session to them and adds their patient-facing screens to the rail under their name, with a persistent banner and a one-click exit — so it is never ambiguous whose record is on screen.",
        },
      },
      {
        label: "What you need",
        entry: {
          what: "Headphones — not speakers — and the quietest room you can find. About 10 minutes.",
          how: "Tones are played to one ear at a time, which speakers cannot do. Room noise masks the quietest tones and makes your hearing look worse than it is.",
          limit:
            "If the room is above about 40 dB(A), low-frequency thresholds will be overstated. The app measures this and flags it on your report rather than hiding it.",
        },
      },
    ],
  },

  /* ========================================================= assessment === */
  {
    id: "assessment",
    icon: IconClipboard,
    title: "The assessment",
    route: "/assessment",
    audience: "both",
    intro:
      "Three required steps, roughly 10 minutes, plus optional extras you are asked about rather than given. Each step saves as you finish it, so you can stop and come back.",
    entries: [
      {
        label: "Step 1 — About you",
        entry: {
          what: "What your tinnitus sounds like, which ear, how long you have had it, and a few yes/no questions.",
          how: "Some answers change the whole pathway. A percept that pulses with your heartbeat, or one strictly in one ear, is handled differently from the start.",
          clinical:
            "Captures character, laterality, onset date, pulsatility, somatic modulation, hyperacusis, hearing-aid use, occupational noise years, comorbidities and medication. Feeds the red-flag rules and the predictive feature vector.",
        },
      },
      {
        label: "Step 2a — Calibration",
        entry: {
          what: "You set your volume so a reference tone sits at a defined loudness, and confirm left and right are the right way round.",
          how: "A browser has no idea how loud your headphones actually are. Levelling one known tone gives everything after it a reference point. If you have done this before on the same headphones, you can reuse it with one tap.",
          clinical:
            "1 kHz reference levelled to a conversational anchor (~65 dB SPL), then digital attenuation converted to estimated dB HL using the ISO 389 RETSPL table for the declared transducer class. Ambient noise optionally sampled from the microphone. The device profile is stored on the assessment for provenance.",
          limit:
            "This produces a screening estimate, not calibrated clinical audiometry. It is reliable for tracking one patient on one set of headphones over time. It is not a sound-booth substitute, and every threshold in the app is labelled accordingly.",
        },
      },
      {
        label: "Step 2b — Hearing test",
        entry: {
          what: "Tones get quieter and quieter; you press a button whenever you hear one, however faint.",
          how: "The level moves down when you respond and up when you do not, closing in on the quietest tone you can reliably detect. Some 'tones' are silent on purpose — if you respond to those, the whole test gets flagged.",
          clinical:
            "Modified Hughson-Westlake: 10 dB down on a response, 5 dB up on none, threshold taken as the lowest level with 2 of 3 ascending responses. Randomised inter-stimulus intervals prevent anticipation. Silent catch trials every 7th presentation detect false positives. 1 kHz is tested first and repeated last; the two must agree within 10 dB. Octave frequencies are standard; 3 kHz and 6 kHz are added only when adjacent octaves differ by ≥20 dB, per the BSA recommended procedure — typically 12 threshold searches rather than 16.",
        },
      },
      {
        label: "Step 3 — How it affects you",
        entry: {
          what: "38 short questions about how tinnitus affects your life, sleep, mood and stress. That is the whole required set. If your answers indicate a longer questionnaire, it is offered — and you can say 'not now'.",
          how: "Nothing is ever asked twice. The longer anxiety and stress questionnaires contain the short ones you already answered, so they only add the five or six questions that are genuinely new. If you skip an offered questionnaire it is recorded as recommended and outstanding, so your clinician knows it is missing rather than assuming you scored well.",
          clinical:
            "Core battery, 38 items: THI-25 (3 subscales, MCID 7), 4 VAS scales, GAD-2, PHQ-2, PSS-4 and one tinnitus-specific sleep item. Stepped escalation — GAD-2 ≥3 → GAD-7 (+5 items, not 7); PSS-4 ≥6 → PSS-10 (+6 items, not 10); sleep item ≥2 → PSQI (17 items; time in bed is derived from the bedtime and rise-time answers rather than asked a third time); PHQ-2 ≥3 flags for PHQ-9 by the clinician. Worst-case battery is 66 items rather than 73, with 38 required. Escalations are deferrable: a declined long form is written to derived.stepped_protocol.deferred and surfaces on the report as 'indicated but not administered', which is deliberately distinguishable from a negative screen. Short-form scores are never extrapolated onto long-form scales.",
          limit:
            "The THI is the one instrument here that is never shortened. It is the score treatment is judged against, its 7-point MCID only holds for the full 25 items, and it is the strongest single feature in the predictive models — a trimmed version would cost more clinically than the two minutes it would save.",
        },
      },
      {
        label: "Optional — Tinnitus matching",
        entry: {
          what: "Offered at the end. Tones are played and you say which is closer to your tinnitus, then how loud it is, then whether a masking sound can cover it.",
          how: "This is the only way to find your actual tinnitus frequency, which is what lets the therapy cut a notch at exactly that pitch. Skipping it still gives you a full assessment and a plan — just a broadband one.",
          clinical:
            "Two-alternative forced-choice bracketing in log-frequency, followed by an explicit octave-confusion check and a test-retest of the first comparison. Then loudness match and minimum masking level in dB SL, loudness discomfort levels, and a 45-second residual-inhibition induction with a sampled recovery curve. Genuinely optional: AAO-HNSF states routine psychoacoustic testing is not required for initial tinnitus assessment.",
          limit:
            "A match that fails the retest is recorded but flagged as not reproducible, and the therapy engine will withhold the notch — a notch on the wrong frequency has no mechanism of benefit.",
        },
      },
    ],
  },

  /* ============================================================ therapy === */
  {
    id: "therapy",
    icon: IconWave,
    title: "Sound therapy",
    route: "/therapy",
    audience: "both",
    intro:
      "Your plan is a set of sound blocks with a daily minutes target. Every sound is generated live in your browser — there are no audio files.",
    entries: [
      {
        label: "How to use it",
        entry: {
          what: "Pick a block, rate how loud your tinnitus is right now, press play, then rate it again at the end. Save the session and it goes on your record.",
          how: "Those two ratings are the point. Over a few weeks the app can measure that one sound moves you 1.4 points and another moves you 0.2, and 'Adapt to my response' reallocates your daily minutes toward what actually works for you.",
        },
      },
      {
        label: "If the page says you have no plan",
        entry: {
          what: "If you have finished an assessment, there is a 'Build my programme' button that generates one from it. If you have not, the assessment comes first — there is nothing to build a plan from.",
          how: "A plan is normally created the moment you finish an assessment, so this button is a recovery path rather than a routine step.",
          clinical:
            "POST /api/therapy/generate, scored from the latest complete assessment. Clinicians reach the same screen through the caseload: opening a patient scopes the session to them and their patient screens — Overview, Assessment, Therapy, Diary, Results, Support — appear in the rail under their name.",
        },
      },
      {
        label: "Why the volume may start low",
        entry: {
          what: "Your prescribed level is measured against your own hearing threshold. That only works if the app knows how loud your headphones are, which is what the calibration step in the assessment establishes.",
          how: "Without a stored calibration for the device you are on, therapy starts at a deliberately quiet fixed level and tells you so, rather than guessing at a level that could be too loud. Use the fader to find the point where your tinnitus and the sound just blend.",
          clinical:
            "The engine's calibration is restored from the patient's saved device profile at session start, so dB SL targets are reachable on any screen rather than only inside the assessment flow. Where no calibration exists the player falls back to −36 dBFS and labels the level as uncalibrated.",
        },
      },
      {
        label: "Setting the level — the most common mistake",
        entry: {
          what: "Turn it up until your tinnitus and the therapy sound just begin to blend, then stop. You should still be able to hear your tinnitus.",
          how: "If it disappears completely the level is too high. Complete masking works against habituation, because your brain never gets the chance to reclassify the sound as unimportant.",
          clinical:
            "Level strategy is selected from the psychoacoustics: mixing point by default; partial masking where residual inhibition is positive and the percept is maskable; sub-threshold where there is masking rebound or reduced sound tolerance. Output is capped 20 dB below the measured LDL and hard-limited in the audio graph.",
        },
      },
      {
        label: "Why there is a silent gap in the sound",
        entry: {
          what: "Deliberate. The band around your own tinnitus frequency is removed. It is not a fault in the audio.",
          how: "Removing energy at your frequency while stimulating everything around it is the mechanism — it reduces the reorganised cortical activity in that region.",
          clinical:
            "Notched sound training (Okamoto et al., PNAS 2010). Three cascaded peaking biquads; the per-stage Q is solved numerically so the composite −3 dB width matches the prescription — cascading sections at the target width produces a notch roughly three times too wide. 'Verify spectrum' shows the achieved attenuation and the residual in-notch energy, computed server-side in SciPy with the same coefficients the browser instantiates.",
        },
      },
      {
        label: "The 15 sound types",
        entry: {
          what: "Notched noise and music, broadband enrichment, partial masking, white/pink/brown noise, ocean surf, rainfall, forest ambience, fractal tones, modulated flanking noise, coordinated-reset tones, bimodal sound-plus-haptic, binaural relaxation, paced breathing, overnight fade, and residual-inhibition bursts.",
          how: "They fall into families: neuromodulation aims to change the abnormal activity; masking gives immediate relief; habituation lowers how much attention the sound captures; relaxation targets the stress that amplifies it; sleep blocks fade out so you are not under sound all night.",
          clinical:
            "All synthesised procedurally in Web Audio — no assets, works offline. Each block is a full synthesis recipe (filter chain, level, modulation) rather than a file, so the prescription is parameterised and auditable.",
        },
      },
      {
        label: "How long before it works",
        entry: {
          what: "Eight to twelve weeks, not days. Consistency beats intensity — two 30-minute sessions you actually complete daily beat a 3-hour session once a week.",
          limit:
            "Some people find the first week slightly worse as they start paying more attention to the sound. That is expected. But if your tinnitus is consistently louder *after* sessions, stop and tell your clinician — the level or the sound type is wrong for you.",
        },
      },
    ],
  },

  /* ============================================================== diary === */
  {
    id: "diary",
    icon: IconCalendar,
    title: "Daily diary",
    route: "/diary",
    audience: "both",
    intro: "Thirty seconds a day. It is the only thing that shows whether treatment is working.",
    entries: [
      {
        label: "What to log",
        entry: {
          what: "How loud it was, how much it bothered you, stress, sleep, and any triggers from the checklist.",
          how: "Triggers are a fixed list rather than free text on purpose — consistent labels are what make the statistics valid across weeks.",
        },
      },
      {
        label: "What actually affects you",
        entry: {
          what: "After a few weeks, the app compares your intensity on days you logged a trigger against days you did not, and reports which ones genuinely track with worse days.",
          how: "This is your own data, not general advice. It beats any leaflet telling you to avoid caffeine.",
          clinical:
            "Welch's t statistic and Cohen's d, requiring at least three exposed and three unexposed days before a trigger is reported at all. Reported as within-patient observational association, explicitly not causation.",
        },
      },
      {
        label: "Automatic alerts",
        entry: {
          what: "If your entries show a sustained rise, a collapse in sleep, or you stop logging altogether, your clinician is notified.",
          clinical:
            "Escalation at +1.5 points over 7 days versus the preceding fortnight; sleep collapse below 5 h mean over a week; disengagement at 10 days without an entry. Alerts are deduplicated by kind so the same finding does not re-fire.",
        },
      },
    ],
  },

  /* ============================================================ support === */
  {
    id: "support",
    icon: IconChat,
    title: "Support chat",
    route: "/support",
    audience: "both",
    intro:
      "An assistant that knows your results, available at any hour, in English, Tamil, Hindi, Telugu, Spanish or French.",
    entries: [
      {
        label: "What it can help with",
        entry: {
          what: "Explaining your results, sleep, breathing exercises, working through a difficult thought, how to use your therapy, hearing protection, medication questions.",
          how: "It answers using your own numbers rather than in generalities, and it will tell you when something needs a real clinician.",
        },
      },
      {
        label: "Crisis numbers are always on the page",
        entry: {
          what: "The panel at the bottom of the support column lists the crisis lines for your region, and each number is tappable — on a phone it dials.",
          how: "They are shown at all times rather than hidden behind a link. You do not need to be in crisis to call one, and nobody should have to go looking for a phone number while distressed.",
        },
      },
      {
        label: "Safety",
        entry: {
          what: "If you write something suggesting you might harm yourself, or describe an urgent medical sign, it stops and points you to real help immediately — and notifies your clinical team.",
          clinical:
            "Crisis and red-flag routing is deterministic and runs before any language model is consulted, so an urgent disclosure always produces the same correct response and always raises a critical alert. It is never delegated to a model's judgement.",
          limit:
            "It does not diagnose, does not prescribe, and does not replace your audiologist. In an emergency, contact emergency services.",
        },
      },
    ],
  },

  /* =========================================================== your ear === */
  {
    id: "learn",
    icon: IconEar,
    title: "Inside your ear",
    route: "/learn",
    audience: "both",
    intro: "An interactive 3D model built from your own hearing test.",
    entries: [
      {
        label: "What you are looking at",
        entry: {
          what: "Each small block along the cochlear spiral is a group of hair cells. Green means healthy, gold means some loss, red means significant loss — coloured from your own thresholds. The white marker is your tinnitus frequency.",
          how: "Your percept lands inside your own damaged region. That correspondence is the mechanism, shown on your data — it is usually the moment people stop asking whether the tinnitus is imaginary.",
          clinical:
            "Hair cells are positioned by the Greenwood cochlear frequency-position function, f = 165.4·(10^2.1x − 0.88), so each sits at the place that genuinely responds to its frequency. A travelling wave animates along the basilar membrane.",
          limit: "A schematic teaching aid built to scale relationships, not an anatomical or diagnostic image.",
        },
      },
    ],
  },

  /* ============================================================ numbers === */
  {
    id: "numbers",
    icon: IconChart,
    title: "Your results and what they mean",
    route: "/results",
    audience: "both",
    intro:
      "The report opens on a plain-language summary. Everything technical is one click below it, and nothing was removed.",
    entries: [
      {
        label: "The two layers",
        entry: {
          what: "You land on a clinical summary: your overall hearing, how severe the tinnitus is, the key findings, things worth knowing, your risk indicators, and what happens next. Under it, 'View full clinical report' opens the complete technical report.",
          how: "The summary answers the questions people actually arrive with, in sentences rather than numbers. The full report has the audiogram, every instrument score, the psychoacoustic measurements, the model's reasoning and the coding — open it whenever you want the detail, or take it to your appointment.",
          clinical:
            "The detail section opens expanded for clinicians and collapsed for patients. 'Print / PDF' always expands it first, so a printed report is never silently missing the audiogram because the reader had it collapsed.",
        },
      },
      {
        label: "THI — Tinnitus Handicap Inventory, /100",
        entry: {
          what: "The main one. It measures how much tinnitus interferes with your life — not how loud it is.",
          how: "It responds to treatment even when the sound itself does not change. A fall of 7 points or more is a real clinical improvement, and it is the number your treatment is judged against.",
          clinical:
            "Newman, Jacobson & Spitzer 1996. 25 items, Yes=4 / Sometimes=2 / No=0. Five grades from Slight to Catastrophic, three subscales (functional 12, emotional 8, catastrophic 5). MCID 7. Maximal responses on the hopelessness cluster (items 5, 8, 19, 23) are flagged separately regardless of total.",
        },
      },
      {
        label: "Matched pitch and loudness",
        entry: {
          what: "The frequency your tinnitus sits at, and how far above your hearing threshold it is.",
          how: "Most people are surprised that the loudness comes out at only a few decibels above threshold even when it feels overwhelming. That gap between measured loudness and experienced intrusiveness is the single most useful thing the assessment demonstrates — and it is why treatment targets distress rather than volume.",
          clinical:
            "Loudness reported in dB SL, referenced to the patient's own threshold at the matched frequency. Pitch match carries a confidence score; below 0.5 the therapy engine withholds the notch.",
        },
      },
      {
        label: "MML and residual inhibition",
        entry: {
          what: "How easily a sound can cover your tinnitus, and whether it goes quiet for a while afterwards.",
          how: "A strong response here predicts that masking-based therapy will help you. No response means habituation and CBT should lead instead.",
          clinical:
            "Minimum masking level in dB SL. RI depth is signed — a negative value means the percept was louder after the masker, which is a contraindication to masking rather than simply 'no effect', and the prescription switches to sub-threshold enrichment.",
        },
      },
      {
        label: "TRI — Tinnitus Reactivity Index, /100",
        entry: {
          what: "A single triage figure combining handicap, annoyance, sleep, anxiety, stress, maskability and sound tolerance.",
          limit:
            "An EchoSense composite, not a validated instrument. Every component and weight is shown in your report, and it is renormalised over what was actually measured so a missing questionnaire does not silently score as zero.",
        },
      },
      {
        label: "The projections",
        entry: {
          what: "Estimated risk of worsening over six months, likelihood that sound therapy helps you, and a projected handicap score.",
          limit:
            "Estimates from models trained on a simulated cohort. They have not been prospectively validated. The model card publishes the held-out performance and says this at the top.",
        },
      },
    ],
  },

  /* ========================================================== clinician === */
  {
    id: "caseload",
    icon: IconUser,
    title: "Caseload and triage",
    route: "/clinic",
    audience: "clinician",
    intro: "The list is ranked by clinical priority, and the ranking is inspectable.",
    entries: [
      {
        label: "How the triage score is built",
        entry: {
          what: "A weighted score, 0–100, with every contributing reason listed on the row.",
          clinical:
            "Emergency red flag +55, urgent +40, early-review flag +18; unacknowledged alerts up to +12; predicted worsening risk up to +22; THI up to +14; a ≥7-point THI deterioration +12; rising diary trend +10; adherence below 40% +8; no diary in 14 days +6; never assessed +9. Safety dominates deliberately — an urgent flag outranks a maximal THI by nearly 3:1.",
          limit:
            "It is a heuristic for ordering attention, not a severity index. The 'Why this order' panel exists so you can disagree with it.",
        },
      },
      {
        label: "Columns",
        entry: {
          what: "THI and its change since baseline, TRI, modelled worsening risk, 28-day adherence, 14-day diary count and trend, open alerts, and time since last assessment.",
          clinical:
            "Δ THI is bolded when it crosses ±7 (the MCID). Diary trend is an OLS slope over the last 14 days expressed in points per week.",
        },
      },
    ],
  },
  {
    id: "redflags",
    icon: IconShield,
    title: "Red-flag screening",
    audience: "clinician",
    intro:
      "Nine rules, run before and independently of the models, so a referral never depends on an ML artifact loading.",
    entries: [
      {
        label: "What is screened",
        entry: {
          what: "Sudden sensorineural hearing loss; pulsatile tinnitus; unilateral tinnitus with ≥15 dB asymmetry; neurological and vestibular accompaniment; severe psychological distress and positive depression screen; hyperacusis with collapsed dynamic range; masking rebound; invalid test environment; sustained diary escalation.",
          clinical:
            "Each returns urgency (routine / soon / urgent / emergency), the recommended action, the evidence that triggered it, and the referral pathway. Following AAO-HNSF and NICE NG155 referral guidance. Sudden SNHL is flagged as an emergency because the corticosteroid window closes sharply after about two weeks.",
        },
      },
    ],
  },
  {
    id: "xai",
    icon: IconTrend,
    title: "Reading the predictions",
    audience: "clinician",
    intro: "Every prediction carries a per-patient attribution you can argue with.",
    entries: [
      {
        label: "The waterfall chart",
        entry: {
          what: "Bars run from the cohort baseline to this patient's prediction. Red bars pushed the risk up, green bars pulled it down. Faded bars mean the value was not measured.",
          clinical:
            "Permutation-sampling Shapley values (Štrumbelj & Kononenko), 48 antithetic orderings against a 256-row cohort background. Local accuracy is enforced, so the bars sum exactly to f(x) − E[f] and the chart cannot omit a contribution. This is deliberately not global feature importance, which answers a different question.",
        },
      },
      {
        label: "Counterfactuals",
        entry: {
          what: "Drag a modifiable value — stress, sleep, anxiety — and re-score to see which lever actually moves the number.",
          limit:
            "Model sensitivity, not a guaranteed treatment effect. Only clinically modifiable fields can be overridden.",
        },
      },
      {
        label: "Model performance",
        entry: {
          what: "Published in full on the model card.",
          clinical:
            "Worsening risk ROC AUC 0.93 (sens 0.96 / spec 0.79 / NPV 0.995 at a Youden-tuned threshold); therapy response 0.87; distress band 0.93 macro-OvR; pitch prediction 81% within half an octave. Binary targets are isotonic-calibrated so a stated probability is usable rather than merely a ranking. THI-at-6-months R² on the *change* is 0.57 — the 0.98 on the absolute level is inflated by baseline THI and is not the headline.",
          limit:
            "The shipped weights are trained on a simulated cohort generated from published epidemiology. No demographic subgroup fairness audit is possible on simulated data; that must be performed before any real deployment. Retraining on real records is a single command.",
        },
      },
    ],
  },
  {
    id: "prescribing",
    icon: IconSpark,
    title: "The therapy engine",
    audience: "clinician",
    intro: "Prescriptions are derived from the measurements, not selected from a menu.",
    entries: [
      {
        label: "How a plan is decided",
        entry: {
          what: "Strategy is chosen from residual inhibition and maskability; blocks are added for the specific drivers found; dose scales with handicap; review interval shortens with risk.",
          clinical:
            "Rebound or reduced sound tolerance forces sub-threshold and overrides any level the models would otherwise suggest. Positive RI with good maskability selects masking-forward. An unreliable pitch match withholds the notch entirely. Sleep and psychological blocks are added on PSQI/GAD-7 thresholds. Every block cites the finding that produced it in the rationale.",
        },
      },
      {
        label: "Adaptation",
        entry: {
          what: "After four or more logged sessions, the plan can be re-weighted from measured per-modality relief.",
          clinical:
            "Mean pre/post VAS drop per modality. Blocks with ≥1.0 points gain time; blocks with ≤0.1 are withdrawn and their minutes reallocated. Requires four sessions — below that there is not enough signal to justify changing a plan.",
        },
      },
      {
        label: "Approval",
        entry: {
          what: "Generated plans stay flagged as AI drafts until a named clinician approves them.",
          clinical: "Same for notes: the SOAP draft must be edited and signed, and codes marked 'verify' confirmed, before it files.",
        },
      },
    ],
  },
  {
    id: "records",
    icon: IconClipboard,
    title: "Records and export",
    audience: "clinician",
    intro: "Coding, documentation and data out.",
    entries: [
      {
        label: "ICD-11 coding",
        entry: {
          what: "A problem list is proposed from the findings, with the reasoning for each code.",
          limit:
            "Codes that could not be verified against the current MMS release are flagged 'verify' rather than asserted. A coding assistant that quietly invents plausible codes is worse than none.",
        },
      },
      {
        label: "HL7 FHIR R4 export",
        entry: {
          what: "A complete Bundle for the encounter, ready to post to an EHR.",
          clinical:
            "One Observation per ear with a component per frequency, a RiskAssessment carrying the model rationale, a CarePlan of therapy blocks, and Conditions with ICD-11 codings. Tinnitus psychoacoustics have no universal LOINC, so they are published under a local CodeSystem — which is what FHIR expects for locally-defined measures rather than guessing at a standard code.",
        },
      },
      {
        label: "Research extract",
        entry: {
          what: "A de-identified CSV across the caseload, from the button on the caseload header.",
          clinical:
            "Consent-gated inclusion; MRN replaced by a salted SHA-256 pseudonym so records link longitudinally but cannot be re-identified; age banded into five-year groups, because exact age plus a rare audiometric profile is re-identifying in a small cohort. 33 columns, one row per completed assessment, date-stamped filename.",
        },
      },
      {
        label: "Diary CSV",
        entry: {
          what: "Patients export their own diary from the Diary screen or the overview; clinicians get the same file for whichever patient they have open.",
          clinical:
            "15 columns, one row per day, UTF-8 with a BOM so Excel reads the multilingual free-text notes correctly, booleans as 1/0, triggers pipe-delimited in a single field, and a filename carrying the MRN and the export date. Exports are fetched with the session token and saved as a blob — a plain link cannot carry an Authorization header, which is why they used to fail silently.",
        },
      },
    ],
  },
];

export default function Guide() {
  const [audience, setAudience] = useState<Audience>("patient");
  const visible = SECTIONS.filter((s) => s.audience === "both" || s.audience === audience);

  return (
    <div className="stack stack-6">
      <header className="pagehead">
        <div className="pagehead__title">
          <span className="label label--signal">Documentation</span>
          <h1 style={{ fontSize: "clamp(2rem, 5vw, 3.25rem)" }}>The guide</h1>
          <p className="lead">
            Every screen, every measurement and every number — what it is, how it is produced, and what it
            cannot tell you.
          </p>
        </div>
        <div className="btn-group">
          <button
            type="button"
            className="btn btn--sm"
            aria-pressed={audience === "patient"}
            onClick={() => setAudience("patient")}
          >
            For patients
          </button>
          <button
            type="button"
            className="btn btn--sm"
            aria-pressed={audience === "clinician"}
            onClick={() => setAudience("clinician")}
          >
            For clinicians
          </button>
        </div>
      </header>

      <div className="grid grid-sidebar" style={{ ["--aside" as string]: "230px" }}>
        {/* -- content ------------------------------------------------------- */}
        <div className="stack stack-6">
          {visible.map((section) => (
            <section key={section.id} id={section.id} className="stack stack-4">
              <div className="row row--tight row--nowrap">
                <span className="iconbadge">
                  <section.icon size={20} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <h2 style={{ fontSize: "var(--fs-h3)" }}>{section.title}</h2>
                  <p className="meta">{section.intro}</p>
                </div>
              </div>

              <div className="stack stack-3">
                {section.entries.map(({ label, entry }) => (
                  <Panel key={label} tight>
                    <div className="stack stack-3">
                      <strong style={{ fontSize: "var(--fs-body)" }}>{label}</strong>
                      <p style={{ fontSize: "var(--fs-small)", lineHeight: 1.6 }}>{entry.what}</p>

                      {entry.how && (
                        <p className="meta" style={{ fontSize: "var(--fs-tiny)", lineHeight: 1.65 }}>
                          {entry.how}
                        </p>
                      )}

                      {entry.clinical && audience === "clinician" && (
                        <Disclosure summary="Method and cut-points">
                          <p className="meta" style={{ lineHeight: 1.65 }}>
                            {entry.clinical}
                          </p>
                        </Disclosure>
                      )}

                      {entry.limit && (
                        <div
                          className="row row--tight row--top row--nowrap"
                          style={{
                            borderLeft: "3px solid var(--warn)",
                            paddingLeft: "var(--s3)",
                          }}
                        >
                          <IconAlert size={15} style={{ color: "var(--warn-ink)", marginTop: 2, flex: "none" }} />
                          <p className="meta" style={{ lineHeight: 1.6 }}>
                            {entry.limit}
                          </p>
                        </div>
                      )}
                    </div>
                  </Panel>
                ))}
              </div>

              {section.route && (
                <Link className="btn btn--sm" to={section.route}>
                  Open {section.title.toLowerCase()}
                </Link>
              )}
            </section>
          ))}

          <Panel tone="sunken">
            <div className="stack stack-2">
              <span className="label">In short</span>
              <p style={{ fontSize: "var(--fs-small)" }}>
                EchoSense is a clinical decision-support prototype. Browser hearing thresholds are screening
                estimates. Predictions come from models trained on a simulated cohort. Terminology codes are
                proposals requiring confirmation. Nothing here replaces assessment by a qualified audiologist —
                and wherever a number appears in this app, that limit appears with it.
              </p>
            </div>
          </Panel>
        </div>

        {/* -- section index -------------------------------------------------- */}
        <nav aria-label="Guide contents">
          <div style={{ position: "sticky", top: "calc(58px + var(--s5))" }}>
            <Panel tight>
              <span className="label" style={{ marginBottom: "var(--s3)" }}>
                Contents
              </span>
              <div className="stack stack-1">
                {visible.map((section) => (
                  <a
                    key={section.id}
                    href={`#${section.id}`}
                    className="row row--tight row--nowrap"
                    style={{
                      textDecoration: "none",
                      color: "var(--ink-2)",
                      fontSize: "var(--fs-tiny)",
                      fontWeight: 600,
                      padding: "5px 0",
                    }}
                  >
                    <section.icon size={15} />
                    <span>{section.title}</span>
                  </a>
                ))}
              </div>
              <hr className="rule rule--tight" />
              <div className="stack stack-2">
                <Chip tone="ghost">
                  {audience === "patient" ? "Patient view" : "Clinician view"}
                </Chip>
                <p className="meta">
                  {audience === "patient"
                    ? "Switch to the clinician view for methods, cut-points and the guidelines each measurement follows."
                    : "Clinical detail is shown under 'Method and cut-points' in each card."}
                </p>
              </div>
            </Panel>

            <Panel tight tone="sunken" style={{ marginTop: "var(--s3)" }}>
              <div className="stack stack-2">
                <span className="label">Need a hand?</span>
                <p className="meta">
                  The <strong>?</strong> in the header replays the short tour of each screen at any time.
                </p>
              </div>
            </Panel>
          </div>
        </nav>
      </div>
    </div>
  );
}
