/** Loaders of the component modules the editor can place, by their path from the project root. */
declare module "virtual:mock-editor/components" {
	export const modules: Readonly<
		Record<string, () => Promise<Readonly<Record<string, unknown>>>>
	>;
}
