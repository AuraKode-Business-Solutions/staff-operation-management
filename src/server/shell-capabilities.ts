import { getCapabilityMap } from "../modules/organizations/capabilities";
import { getPrisma } from "./db";

export async function getEnabledCapabilityKeys(
  organizationId: string,
): Promise<string[]> {
  const capMap = await getCapabilityMap(getPrisma(), organizationId);
  return Object.entries(capMap)
    .filter(([, enabled]) => enabled)
    .map(([key]) => key);
}
