'use client';

import { useId, useState } from 'react';
import type { OracleScope, OracleTopic } from '@ostia/contracts';
import { ScopeSelect } from '@/components/scope-select';
import { Button } from '@/components/ui/button';
import { listOracleTopics } from '@/features/connections/api';

export function OracleScopeSummary({ scope, billing }: { scope: OracleScope; billing: boolean }) {
  return (
    <dl
      aria-label="Effective OCI scope"
      className="grid gap-2 rounded-md border p-3 text-sm sm:grid-cols-2"
    >
      <div>
        <dt className="text-muted-foreground">Region</dt>
        <dd>{scope.region}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Compartment</dt>
        <dd className="break-all">
          {scope.compartment === scope.tenancy ? 'Tenancy root' : scope.compartment}
        </dd>
      </div>
      {billing && (
        <div>
          <dt className="text-muted-foreground">Billing scope</dt>
          <dd>Tenancy</dd>
        </div>
      )}
    </dl>
  );
}

export function OracleTopicPicker({
  account,
  region,
  compartment,
  disabled,
  value,
  onChange,
}: {
  account: string;
  region?: string;
  compartment?: string;
  disabled: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const [topics, setTopics] = useState<OracleTopic[]>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function discover() {
    setLoading(true);
    setError('');
    setTopics(undefined);
    try {
      setTopics(
        await listOracleTopics({ account, oracleRegion: region, oracleCompartmentId: compartment }),
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not list Notifications topics.');
    } finally {
      setLoading(false);
    }
  }
  return (
    <div className="space-y-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled || loading}
        onClick={() => void discover()}
      >
        {loading ? 'Loading topics…' : 'Find topics in this compartment'}
      </Button>
      {!disabled && topics?.length ? (
        <ScopeSelect
          id={id}
          label="Discovered topics"
          value={value}
          onChange={onChange}
          options={topics.map((topic) => ({ value: topic.id, label: topic.name }))}
        />
      ) : (
        !disabled &&
        topics?.length === 0 && (
          <p role="status" className="text-muted-foreground text-xs">
            No active topics returned for this scope.
          </p>
        )
      )}
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
      <p className="text-muted-foreground text-xs">
        Verify access checks topic read access. Publishing is a separate permission.
      </p>
    </div>
  );
}
