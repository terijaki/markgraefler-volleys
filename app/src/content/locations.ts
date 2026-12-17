import type { LocationRecord } from "./types";

export const locations = {
  "sporthalle-ii-muellheim": {
    name: "Sporthalle II Müllheim",
    street: "Bismarckstraße 12A",
    postal: "79379",
    city: "Müllheim",
  },
  "kreissporthalle-staufen": {
    name: "Kreissporthalle Staufen",
    street: "Krichelnweg 1",
    postal: "79219",
    city: "Staufen",
  },
} as const satisfies Record<string, LocationRecord>;

export type LocationId = keyof typeof locations;

export function listLocations(): Array<{ id: LocationId } & LocationRecord> {
  return (Object.keys(locations) as LocationId[]).map((id) => ({
    id,
    ...locations[id],
  }));
}

export function getLocation(id: string): ({ id: LocationId } & LocationRecord) | null {
  if (!Object.hasOwn(locations, id)) return null;
  const locationId = id as LocationId;
  return { id: locationId, ...locations[locationId] };
}
