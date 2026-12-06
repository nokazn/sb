/** The given classes in order, separated by spaces, skipping the ones that are off. */
export const joinClassNames = (
	...classNames: readonly (string | false | undefined)[]
) => classNames.filter(Boolean).join(" ");
