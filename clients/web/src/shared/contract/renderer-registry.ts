export type RendererRegistration = { name: string; executable: string };
export type RendererRegistry = {
  registrations: Record<string, RendererRegistration>;
  associations: Record<string, string>;
  choose: boolean;
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readRendererRegistry(value: unknown): RendererRegistry {
  if (
    !record(value) ||
    !record(value.registrations) ||
    !record(value.associations) ||
    typeof value.choose !== 'boolean'
  ) {
    throw new Error('The renderer registry response is invalid.');
  }
  const registrations = Object.fromEntries(
    Object.entries(value.registrations).map(([id, registration]) => {
      if (
        !record(registration) ||
        typeof registration.name !== 'string' ||
        typeof registration.executable !== 'string'
      ) {
        throw new Error('A renderer registration is invalid.');
      }
      return [id, { name: registration.name, executable: registration.executable }] as const;
    }),
  );
  const associations = Object.fromEntries(
    Object.entries(value.associations).map(([type, id]) => {
      if (typeof id !== 'string' || !Object.hasOwn(registrations, id)) {
        throw new Error('A renderer association is invalid.');
      }
      return [type, id] as const;
    }),
  );
  return { registrations, associations, choose: value.choose };
}

export function readChosenRenderer(value: unknown): string {
  if (!record(value) || typeof value.path !== 'string') throw new Error('The chosen executable path is invalid.');
  return value.path;
}
