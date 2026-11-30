import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { describeError } from "@/api/errors";
import { instanceSettingsApi, type TelemetrySetting } from "@/api/instanceSettings";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { queryKeys } from "../lib/queryKeys";

function statusLine(setting: TelemetrySetting): string {
  if (setting.lockedOffBy === "environment") {
    return `Off: the server environment forbids it (DO_NOT_TRACK, PAPERCLIP_TELEMETRY_DISABLED or a CI variable). The saved setting is ${setting.enabled ? "on" : "off"}.`;
  }
  if (setting.active) return "On: this server is sending usage events.";
  if (setting.enabled) return "On in the config file, but this server is not sending.";
  return "Off: this server sends no usage events.";
}

/**
 * The product-telemetry switch of the instance. The server keeps it in the
 * instance config file, the one place the server and the CLI both read.
 */
export function InstanceTelemetrySetting({ disabled = false }: { disabled?: boolean }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.instance.telemetrySetting,
    queryFn: () => instanceSettingsApi.getTelemetry(),
  });
  const mutation = useMutation({
    mutationFn: (enabled: boolean) => instanceSettingsApi.setTelemetry(enabled),
    onSuccess: (setting) => queryClient.setQueryData(queryKeys.instance.telemetrySetting, setting),
  });
  const setting = query.data;
  const error = mutation.error ?? query.error;

  return (
    <section>
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1.5">
          <h2 className="text-sm font-semibold">Product telemetry</h2>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Usage events about agents, runs, routines and connectors, tagged with a random install ID and sent to
            Paperclip. The setting is saved in the instance config file: the server follows it at once, the CLI from
            its next command.
          </p>
          <p className="max-w-2xl text-sm text-muted-foreground" role="status">
            {setting ? statusLine(setting) : query.isError ? null : "Reading the setting…"}
          </p>
          {setting && !setting.editable ? (
            <p className="max-w-2xl text-sm text-muted-foreground">
              This instance has no config file that can be changed from here.
            </p>
          ) : null}
          {error ? (
            <p className="max-w-2xl text-sm text-destructive" role="alert">{describeError(error).body}</p>
          ) : null}
        </div>
        <ToggleSwitch
          checked={setting?.enabled === true}
          onCheckedChange={() => { if (setting) mutation.mutate(!setting.enabled); }}
          disabled={disabled || !setting || !setting.editable || mutation.isPending}
          aria-label="Toggle product telemetry"
        />
      </div>
    </section>
  );
}
