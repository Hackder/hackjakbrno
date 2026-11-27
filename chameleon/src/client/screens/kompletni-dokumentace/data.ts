import { useQuery } from "@tanstack/react-query";

import { api, call } from "../../api.ts";

/** The patient's documents (both document screens read the same query). */
export function useDocuments(patientId: number | null) {
  return useQuery({
    queryKey: ["documents", patientId],
    queryFn: async () =>
      call(
        api.patients[":id"].documents.$get({
          param: { id: String(patientId) },
        }),
      ),
    enabled: patientId !== null,
  });
}

export function useRecordTypes() {
  return useQuery({
    queryKey: ["record-types"],
    queryFn: async () => call(api["record-types"].$get()),
    staleTime: Infinity,
  });
}
