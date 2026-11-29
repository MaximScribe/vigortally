import { calculateTargets } from '@vigortally/core';
import type { Profile } from '@vigortally/schema';
import { screen, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { formatNumber } from '../lib/format';
import { FakeServer, testProfile, testUser } from '../test/fakeServer';
import { renderApp } from '../test/renderApp';

const age = 30;
const birthYear = new Date().getFullYear() - age;

/** A fake server whose account hasn't been onboarded yet and that stores profile updates. */
function newAccountServer(start: Partial<Profile> = {}) {
  const server = new FakeServer();
  let profile: Profile = { ...testProfile, onboarding: 'pending', ...start };
  server
    .on('GET', '/me', () => ({ user: testUser, profile }))
    .on('PATCH', '/me/profile', ({ body }) => {
      const patch = body as Partial<Profile>;
      profile = { ...profile, ...patch, targets: { ...profile.targets, ...patch.targets } };
      return profile;
    })
    .on('PUT', '/weigh-ins/:id', ({ body }) => body)
    .on('GET', '/weigh-ins', () => []);
  return server;
}

describe('onboarding', () => {
  test('asks about body, goal and activity, then saves the calculated targets', async () => {
    const server = newAccountServer();
    const { user } = renderApp('/', server);

    expect(await screen.findByRole('heading', { name: 'About you' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose an option');

    await user.click(screen.getByRole('radio', { name: 'Male' }));
    await user.type(screen.getByLabelText('Birth year'), String(birthYear));
    await user.type(screen.getByLabelText('Height'), '180');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByRole('heading', { name: 'Weight & goal' })).toBeVisible();
    await user.type(screen.getByLabelText('Current weight'), '80');
    await user.type(screen.getByLabelText('Goal weight'), '85');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('alert')).toHaveTextContent('below your current weight');
    await user.clear(screen.getByLabelText('Goal weight'));
    await user.type(screen.getByLabelText('Goal weight'), '75');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByRole('heading', { name: 'Activity' })).toBeVisible();
    await user.click(screen.getByRole('radio', { name: /Moderately active/ }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    const expected = calculateTargets({
      sex: 'male',
      age,
      heightCm: 180,
      weightKg: 80,
      activityLevel: 'moderate',
      goal: 'lose',
      targetWeightKg: 75,
      paceKgPerWeek: 0.5,
    });
    expect(screen.getByRole('heading', { name: 'Your targets' })).toBeVisible();
    expect(screen.getByText(formatNumber(expected.kcal, 0))).toBeVisible();
    expect(screen.getByText(/reach 75 kg in about 10 weeks/)).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Start tracking' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Activities' })).toBeVisible();

    const weighIn = server.calls.find((c) => c.method === 'PUT' && c.path.startsWith('/weigh-ins'));
    expect(weighIn?.body).toMatchObject({ weightKg: 80 });
    const patch = server.calls.find((c) => c.method === 'PATCH' && c.path === '/me/profile');
    expect(patch?.body).toEqual({
      units: 'metric',
      onboarding: 'done',
      body: {
        sex: 'male',
        birthYear,
        heightCm: 180,
        activityLevel: 'moderate',
        goal: 'lose',
        targetWeightKg: 75,
        paceKgPerWeek: 0.5,
      },
      targets: {
        kcal: expected.kcal,
        protein: expected.protein,
        carbs: expected.carbs,
        fat: expected.fat,
        waterMl: expected.waterMl,
      },
    });
  });

  test('can be skipped and keeps the default targets', async () => {
    const server = newAccountServer();
    const { user } = renderApp('/', server);

    await user.click(await screen.findByRole('button', { name: 'Skip for now' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Activities' })).toBeVisible();
    const patch = server.calls.find((c) => c.method === 'PATCH');
    expect(patch?.body).toEqual({ onboarding: 'skipped' });
  });

  test('converts imperial answers to metric', async () => {
    const server = newAccountServer();
    const { user } = renderApp('/', server);

    await user.click(await screen.findByRole('radio', { name: 'lb, ft' }));
    await user.click(screen.getByRole('radio', { name: 'Female' }));
    await user.type(screen.getByLabelText('Birth year'), String(birthYear));
    await user.type(screen.getByLabelText('Height (feet)'), '5');
    await user.type(screen.getByLabelText('Height (inches)'), '6');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await user.type(screen.getByLabelText('Current weight'), '150');
    await user.click(screen.getByRole('radio', { name: 'Maintain' }));
    expect(screen.queryByLabelText('Goal weight')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('radio', { name: /Lightly active/ }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Start tracking' }));
    await screen.findByRole('heading', { level: 1, name: 'Activities' });

    const patch = server.calls.find((c) => c.method === 'PATCH')?.body as Partial<Profile>;
    expect(patch.units).toBe('imperial');
    expect(patch.body).toMatchObject({
      heightCm: 167.6, // 66 in
      goal: 'maintain',
      targetWeightKg: null,
      paceKgPerWeek: 0,
    });
    const weighIn = server.calls.find((c) => c.method === 'PUT')?.body as { weightKg: number };
    expect(weighIn.weightKg).toBe(68); // 150 lb
  });

  test('targets can be recalculated from Profile & goals, starting from the stored answers', async () => {
    const server = newAccountServer({
      onboarding: 'done',
      body: {
        sex: 'female',
        birthYear,
        heightCm: 165,
        activityLevel: 'light',
        goal: 'maintain',
        targetWeightKg: null,
        paceKgPerWeek: 0,
      },
    });
    server.on('GET', '/weigh-ins', () => [
      { id: '00000000-0000-4000-8000-000000000111', date: '2026-11-01', weightKg: 62 },
    ]);
    const { user } = renderApp('/settings/profile', server);

    const section = (await screen.findByText(/Maintaining your weight, lightly active/))
      .parentElement!;
    await user.click(within(section).getByRole('link', { name: 'Recalculate targets' }));

    expect(await screen.findByRole('heading', { name: 'About you' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Skip for now' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeVisible();
    expect(screen.getByRole('radio', { name: 'Female' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText('Height')).toHaveValue('165');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByLabelText('Current weight')).toHaveValue('62');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('radio', { name: /Very active/ }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Save targets' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Profile & goals' })).toBeVisible();
    // The weight didn't change, so no new weigh-in.
    expect(server.calls.some((c) => c.method === 'PUT')).toBe(false);
    const patch = server.calls.find((c) => c.method === 'PATCH')?.body as Partial<Profile>;
    expect(patch.body?.activityLevel).toBe('active');
  });
});
