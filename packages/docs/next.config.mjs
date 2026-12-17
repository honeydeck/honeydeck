import { createMDX } from "fumadocs-mdx/next";

const withMDX = createMDX();

/** @type {import("next").NextConfig} */
const config = {
	reactStrictMode: true,
	devIndicators: false,
	agentRules: false,
	experimental: {
		agentUpgrade: false,
	},
	transpilePackages: ["@honeydeck/honeydeck"],
};

export default withMDX(config);
