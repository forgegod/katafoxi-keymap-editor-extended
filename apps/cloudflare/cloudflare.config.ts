import { bindings, defineConfig, defineContainer, exports } from "cf/config";
import { readBuildMetadata } from "../web/src/lib/build-metadata.js";

const WORKER_NAME = "zmkee";

const keymapContainer = defineContainer({
	name: `${WORKER_NAME}-keymapcontainer`,
	image: {
		dockerfile: "../../Dockerfile",
		buildContext: "../..",
		buildVars: {
			...readBuildMetadata(),
			VITE_ENABLE_GITHUB: "true",
			VITE_ENABLE_LOCAL: "false",
			VITE_GITHUB_APP_NAME: "zmkee",
		},
	},
	instanceType: "lite",
	maxInstances: 1,
	schedulingPolicy: "default",
});

export default defineConfig({
	accountId: "2bd90a32ad465c7800f9b8a75e95d5bd",
	worker: {
		name: WORKER_NAME,
		compatibilityDate: "2026-10-09",
		entrypoint: "src/index.ts",
		workersDev: true,
		previewUrls: false,
		env: {
			APP_BASE_URL: bindings.text("https://zmkee.forgegod.workers.dev"),
			GITHUB_APP_ID: bindings.text("5255156"),
			ENABLE_GITHUB: bindings.text("true"),
			KEYMAP_APP: bindings.durableObject({
				worker: WORKER_NAME,
				exportName: "KeymapContainer",
			}),
		},
		exports: {
			KeymapContainer: exports.durableObject({
				storage: "sqlite",
				container: keymapContainer,
			}),
		},
	},
	containers: [keymapContainer],
});
