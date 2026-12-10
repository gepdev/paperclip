import { useContext } from "react";
import { QueryClient, QueryClientContext, useQuery } from "@tanstack/react-query";
import { instanceSettingsApi } from "@/api/instanceSettings";
import { setNumberFormatLocale } from "@/lib/number-format";
import { queryKeys } from "@/lib/queryKeys";

let detachedClient: QueryClient | null = null;
function getDetachedClient(): QueryClient {
  detachedClient ??= new QueryClient();
  return detachedClient;
}

/**
 * Hands the instance's number format to the formatting helpers and returns its
 * tag, for the caller to remount what is already on screen when it changes.
 *
 * It is the general-settings read the task page, the live transcripts and the
 * settings page share, and the saved query cache restores it at start: after
 * the first visit the format is known before the first paint. Until it is
 * known, and when the read fails, figures are written in the default format.
 */
export function useInstanceNumberFormat(): string {
  const contextClient = useContext(QueryClientContext);
  const query = useQuery(
    {
      queryKey: queryKeys.instance.generalSettings,
      queryFn: () => instanceSettingsApi.getGeneral(),
      enabled: contextClient != null,
    },
    contextClient ?? getDetachedClient(),
  );
  return setNumberFormatLocale(query.data?.numberFormatLocale);
}
