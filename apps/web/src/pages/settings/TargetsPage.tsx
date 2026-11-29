import type { Me } from '@vigortally/client';
import { today } from '@vigortally/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useApi } from '../../api/ApiProvider';
import { meQueryKey, useMe } from '../../auth/AuthGate';
import { ErrorMessage } from '../../components/forms';
import { newId } from '../../lib/ids';
import { TargetsWizard, type WizardResult } from '../../onboarding/TargetsWizard';

/** Recalculates the daily targets from Profile & goals, starting from the stored answers. */
export function TargetsPage() {
  const api = useApi();
  const me = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const weighIns = useQuery({ queryKey: ['weigh-ins', 'all'], queryFn: () => api.weighIns.list() });
  const latest = weighIns.data?.at(-1) ?? null;

  const save = useMutation({
    mutationFn: async ({ units, body, weightKg, targets }: WizardResult) => {
      if (latest?.weightKg !== weightKg) {
        await api.weighIns.save({ id: newId(), date: today(), weightKg });
      }
      return api.me.updateProfile({ units, body, targets, onboarding: 'done' });
    },
    onSuccess: async (profile) => {
      queryClient.setQueryData<Me>(meQueryKey, { ...me, profile });
      await queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== meQueryKey[0] });
      await navigate({ to: '/settings/profile' });
    },
  });

  if (weighIns.isPending) return <div className="vt-page" aria-busy="true" />;
  if (weighIns.isError) {
    return (
      <div className="vt-page">
        <ErrorMessage error={weighIns.error} />
      </div>
    );
  }

  return (
    <div className="vt-page">
      <TargetsWizard
        initial={{
          units: me.profile.units,
          body: me.profile.body,
          weightKg: latest?.weightKg ?? null,
        }}
        submitLabel="Save targets"
        busy={save.isPending}
        error={save.error}
        onSubmit={(result) => save.mutate(result)}
        onCancel={() => void navigate({ to: '/settings/profile' })}
      />
    </div>
  );
}
