import {
  ageFromBirthYear,
  calculateTargets,
  cmToFeetInches,
  displayWeight,
  feetInchesToCm,
  inputWeightToKg,
  paceOptions,
  type TargetResult,
} from '@vigortally/core';
import type {
  ActivityLevel,
  BodyProfile,
  Profile,
  Sex,
  UnitSystem,
  WeightGoal,
} from '@vigortally/schema';
import { useState, type ReactNode } from 'react';
import { Button, ErrorMessage, Form, TextField } from '../components/forms';
import { formatNumber, paceText } from '../lib/format';
import './onboarding.css';

export interface WizardResult {
  units: UnitSystem;
  body: BodyProfile;
  weightKg: number;
  targets: Profile['targets'];
}

export interface WizardInitial {
  units: UnitSystem;
  body: BodyProfile | null;
  weightKg: number | null;
}

interface WizardProps {
  initial: WizardInitial;
  /** Label of the last button, e.g. "Start tracking". */
  submitLabel: string;
  busy?: boolean;
  error?: unknown;
  onSubmit: (result: WizardResult) => void;
  /** Shown as a "Skip for now" button on every step when given. */
  onSkip?: () => void;
  /** Shown as a "Cancel" button on every step when given. */
  onCancel?: () => void;
}

const activityOptions: { value: ActivityLevel; label: string; hint: string }[] = [
  { value: 'sedentary', label: 'Mostly sitting', hint: 'Desk job and little exercise' },
  {
    value: 'light',
    label: 'Lightly active',
    hint: 'On your feet part of the day, or exercise 1–3 days a week',
  },
  { value: 'moderate', label: 'Moderately active', hint: 'Exercise 3–5 days a week' },
  { value: 'active', label: 'Very active', hint: 'Hard exercise 6–7 days a week' },
  {
    value: 'very_active',
    label: 'Extremely active',
    hint: 'A physical job plus training, or training twice a day',
  },
];

const steps = ['About you', 'Weight & goal', 'Activity', 'Your targets'] as const;

interface Answers {
  units: UnitSystem;
  sex: Sex | null;
  birthYear: string;
  heightCm: string;
  feet: string;
  inches: string;
  /** In the chosen unit. */
  weight: string;
  goal: WeightGoal;
  /** In the chosen unit. */
  targetWeight: string;
  pace: number;
  activityLevel: ActivityLevel | null;
}

function initialAnswers({ units, body, weightKg }: WizardInitial): Answers {
  const height = body ? cmToFeetInches(body.heightCm) : null;
  const weightText = (kg: number | null) =>
    kg === null ? '' : String(displayWeight(kg, units).value);
  return {
    units,
    sex: body?.sex ?? null,
    birthYear: body ? String(body.birthYear) : '',
    heightCm: body ? String(body.heightCm) : '',
    feet: height ? String(height.feet) : '',
    inches: height ? String(height.inches) : '',
    weight: weightText(weightKg),
    goal: body?.goal ?? 'lose',
    targetWeight: weightText(body?.targetWeightKg ?? null),
    pace: body && body.paceKgPerWeek > 0 ? body.paceKgPerWeek : 0.5,
    activityLevel: body?.activityLevel ?? null,
  };
}

/** Parses a number field; empty or invalid text gives NaN. */
function num(text: string): number {
  return text.trim() === '' ? NaN : Number(text.replace(',', '.'));
}

function heightCmOf(a: Answers): number {
  return a.units === 'metric' ? num(a.heightCm) : feetInchesToCm(num(a.feet), num(a.inches) || 0);
}

function kgOf(text: string, units: UnitSystem): number {
  return inputWeightToKg(num(text), units);
}

/** The first problem on a step, or null when it's complete. */
function validate(step: number, a: Answers, now: Date): string | null {
  if (step === 0) {
    if (!a.sex) return 'Choose an option for the energy formula.';
    const year = num(a.birthYear);
    const age = ageFromBirthYear(year, now);
    if (!Number.isInteger(year) || age < 13 || age > 110) return 'Enter your birth year.';
    const height = heightCmOf(a);
    if (!(height >= 100 && height <= 250)) return 'Enter your height.';
  }
  if (step === 1) {
    const weight = kgOf(a.weight, a.units);
    if (!(weight >= 20 && weight <= 400)) return 'Enter your current weight.';
    if (a.goal !== 'maintain') {
      const target = kgOf(a.targetWeight, a.units);
      if (!(target >= 20 && target <= 400)) return 'Enter your goal weight.';
      if (a.goal === 'lose' && target >= weight) {
        return 'To lose weight, the goal weight has to be below your current weight.';
      }
      if (a.goal === 'gain' && target <= weight) {
        return 'To gain weight, the goal weight has to be above your current weight.';
      }
    }
  }
  if (step === 2 && !a.activityLevel) return 'Choose how active you are.';
  return null;
}

function toResult(a: Answers, now: Date): { result: WizardResult; plan: TargetResult } {
  const weightKg = Math.round(kgOf(a.weight, a.units) * 10) / 10;
  const maintain = a.goal === 'maintain';
  const body: BodyProfile = {
    sex: a.sex!,
    birthYear: num(a.birthYear),
    heightCm: Math.round(heightCmOf(a) * 10) / 10,
    activityLevel: a.activityLevel!,
    goal: a.goal,
    targetWeightKg: maintain ? null : Math.round(kgOf(a.targetWeight, a.units) * 10) / 10,
    paceKgPerWeek: maintain ? 0 : a.pace,
  };
  const plan = calculateTargets({ ...body, weightKg, age: ageFromBirthYear(body.birthYear, now) });
  const targets = {
    kcal: plan.kcal,
    protein: plan.protein,
    carbs: plan.carbs,
    fat: plan.fat,
    waterMl: plan.waterMl,
  };
  return { result: { units: a.units, body, weightKg, targets }, plan };
}

/**
 * Asks for body data, weight goal and activity, then shows the calculated daily targets.
 * Used for onboarding and for recalculating from Profile & goals.
 */
export function TargetsWizard({
  initial,
  submitLabel,
  busy,
  error,
  onSubmit,
  onSkip,
  onCancel,
}: WizardProps) {
  const [answers, setAnswers] = useState(() => initialAnswers(initial));
  const [step, setStep] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const now = new Date();

  const set = <K extends keyof Answers>(key: K, value: Answers[K]) => {
    setProblem(null);
    setAnswers((a) => ({ ...a, [key]: value }));
  };

  const setUnits = (units: UnitSystem) => {
    setProblem(null);
    setAnswers((a) => {
      if (a.units === units) return a;
      const convert = (text: string) =>
        Number.isNaN(num(text)) ? '' : String(displayWeight(kgOf(text, a.units), units).value);
      const cm = heightCmOf(a);
      const ftIn = Number.isNaN(cm) ? null : cmToFeetInches(cm);
      return {
        ...a,
        units,
        weight: convert(a.weight),
        targetWeight: convert(a.targetWeight),
        heightCm: Number.isNaN(cm) ? '' : String(Math.round(cm)),
        feet: ftIn ? String(ftIn.feet) : '',
        inches: ftIn ? String(ftIn.inches) : '',
      };
    });
  };

  const setGoal = (goal: WeightGoal) => {
    setProblem(null);
    setAnswers((a) => ({
      ...a,
      goal,
      pace:
        goal === 'maintain' || paceOptions[goal].includes(a.pace)
          ? a.pace
          : goal === 'lose'
            ? 0.5
            : 0.25,
    }));
  };

  const next = () => {
    const issue = validate(step, answers, now);
    if (issue) {
      setProblem(issue);
      return;
    }
    if (step < steps.length - 1) setStep(step + 1);
    else onSubmit(toResult(answers, now).result);
  };

  const weightUnit = answers.units === 'metric' ? 'kg' : 'lb';
  const last = step === steps.length - 1;

  return (
    <div className="vt-wizard">
      <div className="vt-wizard__progress">
        <div className="vt-wizard__progress-row">
          <span className="vt-label">
            Step {step + 1} of {steps.length}
          </span>
          {onSkip && (
            <Button variant="ghost" onClick={onSkip} disabled={busy}>
              Skip for now
            </Button>
          )}
          {onCancel && (
            <Button variant="ghost" onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
          )}
        </div>
        <div
          className="vt-wizard__bar"
          role="progressbar"
          aria-label="Progress"
          aria-valuemin={1}
          aria-valuemax={steps.length}
          aria-valuenow={step + 1}
        >
          <div style={{ width: `${((step + 1) / steps.length) * 100}%` }} />
        </div>
      </div>

      <h1 className="vt-display">{steps[step]}</h1>

      <Form onSubmit={next}>
        {step === 0 && (
          <>
            <p className="vt-muted">
              These answers estimate how much energy your body uses, which sets your daily calories
              and macros.
            </p>
            <Choice
              label="Units"
              value={answers.units}
              onChange={setUnits}
              options={[
                { value: 'metric', label: 'kg, cm' },
                { value: 'imperial', label: 'lb, ft' },
              ]}
            />
            <Choice
              label="Sex (for the energy formula)"
              value={answers.sex}
              onChange={(v) => set('sex', v)}
              options={[
                { value: 'female', label: 'Female' },
                { value: 'male', label: 'Male' },
                { value: 'unspecified', label: 'Prefer not to say' },
              ]}
            />
            <TextField
              label="Birth year"
              inputMode="numeric"
              placeholder="1995"
              value={answers.birthYear}
              onChange={(e) => set('birthYear', e.target.value)}
            />
            {answers.units === 'metric' ? (
              <TextField
                label="Height"
                inputMode="decimal"
                suffix="cm"
                value={answers.heightCm}
                onChange={(e) => set('heightCm', e.target.value)}
              />
            ) : (
              <div className="vt-row">
                <TextField
                  label="Height (feet)"
                  inputMode="numeric"
                  suffix="ft"
                  value={answers.feet}
                  onChange={(e) => set('feet', e.target.value)}
                />
                <TextField
                  label="Height (inches)"
                  inputMode="numeric"
                  suffix="in"
                  value={answers.inches}
                  onChange={(e) => set('inches', e.target.value)}
                />
              </div>
            )}
          </>
        )}

        {step === 1 && (
          <>
            <TextField
              label="Current weight"
              inputMode="decimal"
              suffix={weightUnit}
              value={answers.weight}
              onChange={(e) => set('weight', e.target.value)}
            />
            <Choice
              label="Goal"
              value={answers.goal}
              onChange={setGoal}
              options={[
                { value: 'lose', label: 'Lose weight' },
                { value: 'maintain', label: 'Maintain' },
                { value: 'gain', label: 'Gain weight' },
              ]}
            />
            {answers.goal !== 'maintain' && (
              <>
                <TextField
                  label="Goal weight"
                  inputMode="decimal"
                  suffix={weightUnit}
                  value={answers.targetWeight}
                  onChange={(e) => set('targetWeight', e.target.value)}
                />
                <Choice
                  label="Pace per week"
                  value={answers.pace}
                  onChange={(v) => set('pace', v)}
                  options={paceOptions[answers.goal].map((kg) => ({
                    value: kg,
                    label: paceText(kg, answers.units),
                  }))}
                />
                {answers.goal === 'lose' && answers.pace >= 1 && (
                  <p className="vt-field__hint">
                    Losing {paceText(1, answers.units)} a week is fast. Many people find a slower
                    pace easier to keep up.
                  </p>
                )}
              </>
            )}
          </>
        )}

        {step === 2 && (
          <div className="vt-choice-list" role="radiogroup" aria-label="Activity level">
            {activityOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={answers.activityLevel === option.value}
                className="vt-choice-card"
                onClick={() => set('activityLevel', option.value)}
              >
                <span className="vt-choice-card__label">{option.label}</span>
                <span className="vt-choice-card__hint">{option.hint}</span>
              </button>
            ))}
            <p className="vt-field__hint">
              Count your workouts here. Logged workouts don&apos;t add calories to your day.
            </p>
          </div>
        )}

        {last && <Plan answers={answers} now={now} />}

        {problem && (
          <p className="vt-error" role="alert">
            {problem}
          </p>
        )}
        <ErrorMessage error={error} />

        <div className="vt-wizard__actions">
          {step > 0 && (
            <Button variant="secondary" onClick={() => setStep(step - 1)} disabled={busy}>
              Back
            </Button>
          )}
          <Button type="submit" busy={busy}>
            {last ? submitLabel : 'Continue'}
          </Button>
        </div>
      </Form>
    </div>
  );
}

function Plan({ answers, now }: { answers: Answers; now: Date }) {
  const { result, plan } = toResult(answers, now);
  const units = answers.units;
  const weight = (kg: number) => {
    const w = displayWeight(kg, units);
    return `${w.value} ${w.unit}`;
  };
  const { body, targets } = result;
  const kcal = formatNumber(plan.kcal, 0);

  let summary: ReactNode;
  if (body.goal === 'maintain') {
    summary = <>Eating {kcal} kcal a day keeps your weight about the same.</>;
  } else if (plan.limitedByMinimum) {
    summary = (
      <>
        That pace would take you below the energy your body needs at rest, so your target is {kcal}{' '}
        kcal. You&apos;ll {body.goal} weight more slowly than you chose.
      </>
    );
  } else {
    summary = (
      <>
        Eating {kcal} kcal a day, you&apos;ll {body.goal} about{' '}
        {paceText(body.paceKgPerWeek, units)} a week
        {plan.weeksToGoal !== null && (
          <>
            {' '}
            and reach {weight(body.targetWeightKg!)} in about {plan.weeksToGoal}{' '}
            {plan.weeksToGoal === 1 ? 'week' : 'weeks'}
          </>
        )}
        .
      </>
    );
  }

  return (
    <div className="vt-plan">
      <div className="vt-card vt-plan__kcal">
        <span className="vt-label">Daily calories</span>
        <span className="vt-plan__number">{kcal}</span>
        <span className="vt-muted">kcal</span>
      </div>
      <div className="vt-plan__macros">
        <Macro name="Protein" macro="protein" grams={targets.protein} />
        <Macro name="Carbs" macro="carbs" grams={targets.carbs} />
        <Macro name="Fat" macro="fat" grams={targets.fat} />
      </div>
      <p className="vt-muted">Water: {formatNumber(targets.waterMl / 1000, 2)} l a day</p>
      <p>
        Your body uses about {formatNumber(plan.tdee, 0)} kcal a day, {formatNumber(plan.bmr, 0)} of
        them at rest. {summary}
      </p>
      <p className="vt-field__hint">
        These are estimates to start from, not medical advice. You can change any number later under
        Profile &amp; goals.
      </p>
    </div>
  );
}

function Macro({ name, macro, grams }: { name: string; macro: string; grams: number }) {
  return (
    <div className="vt-card vt-plan__macro">
      <span className="vt-plan__macro-name">
        <span className={`vt-plan__swatch vt-plan__swatch--${macro}`} aria-hidden="true" />
        {name}
      </span>
      <span className="vt-plan__macro-value">{grams} g</span>
    </div>
  );
}

interface ChoiceProps<T extends string | number> {
  label: string;
  value: T | null;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}

/** A labelled segmented control. */
function Choice<T extends string | number>({ label, value, options, onChange }: ChoiceProps<T>) {
  return (
    <div className="vt-field">
      <span className="vt-field__label">{label}</span>
      <div className="vt-segmented" role="radiogroup" aria-label={label}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            className="vt-segmented__option"
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
