import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Stack } from "./Stack.tsx";

describe("Stack", () => {
	it("lays children out in a row when horizontal", () => {
		const markup = renderToStaticMarkup(
			<Stack direction="horizontal">
				<span>a</span>
			</Stack>,
		);
		expect(markup).toContain("flex-direction:row");
	});

	it("lays children out in a column by default", () => {
		expect(renderToStaticMarkup(<Stack />)).toContain("flex-direction:column");
	});
});
