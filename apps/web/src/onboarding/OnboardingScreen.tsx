import type { Me } from '@vigortally/client';
import { today } from '@vigortally/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useApi } from '../api/ApiProvider';
import { meQueryKey } from '../auth/AuthGate';
import { newId } from '../lib/ids';
import { TargetsWizard, type WizardResult } from './TargetsWizard';

/**
 * Shown once after a new account signs in: asks the questions that set the daily targets,
 * and logs the current weight as the first weigh-in.
 */
export function OnboardingScreen({ me }: { me: Me }) {
  const api = useApi();
  const queryClient = useQueryClient();

  const entered = async (profile: Me['profile']) => {
    // Other cached data (today's weigh-in, targets) may change; /me is already up to date.
    await queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== meQueryKey[0] });
    queryClient.setQueryData<Me>(meQueryKey, { ...me, profile });
  };

  const finish = useMutation({
    mutationFn: async ({ units, body, weightKg, targets }: WizardResult) => {
      await api.weighIns.save({ id: newId(), date: today(), weightKg });
      return api.me.updateProfile({ units, body, targets, onboarding: 'done' });
    },
    onSuccess: entered,
  });
  const skip = useMutation({
    mutationFn: () => api.me.updateProfile({ onboarding: 'skipped' }),
    onSuccess: entered,
  });

  return (
    <div className="vt-onboarding">
      <TargetsWizard
        initial={{ units: me.profile.units, body: me.profile.body, weightKg: null }}
        submitLabel="Start tracking"
        busy={finish.isPending || skip.isPending}
        error={finish.error ?? skip.error}
        onSubmit={(result) => finish.mutate(result)}
        onSkip={() => skip.mutate()}
      />
    </div>
  );
}
