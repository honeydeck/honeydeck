import { existsSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import type {
	ArrowFunctionExpression,
	BindingPattern,
	Function as FunctionNode,
	ParamPattern,
	TSInterfaceDeclaration,
	TSSignature,
	TSType,
	TSTypeAliasDeclaration,
	VariableDeclarator,
} from "oxc-parser";
import type { ComponentPropDoc } from "../runtime/types.ts";
import {
	leadingJSDocDescriptions,
	moduleExportNameText,
	nodeText,
	parseSourceFile,
	propertyKeyText,
	type SourceFile,
	topLevelDeclarations,
} from "./source-ast.ts";

const SOURCE_EXTENSIONS = [".tsx", ".ts", ".jsx", ".js"];
const COMPONENT_DOC_EXPORT_EXCLUSIONS = new Set([
	"Button",
	"COLOR_MODES",
	"ColorModeCycleButton",
]);

export type DiscoveredComponentDoc = {
	componentName: string;
	modulePath: string;
	publicModuleSpecifier: string;
	markdown: string;
	props: ComponentPropDoc[];
};

export type ComponentDocCrawlResult = {
	barrelPath: string;
	docs: DiscoveredComponentDoc[];
	watchedFiles: string[];
	warnings: string[];
};

export type CrawlComponentDocsOptions = {
	packageRoot: string;
};

export function crawlComponentDocs({
	packageRoot,
}: CrawlComponentDocsOptions): ComponentDocCrawlResult {
	const barrelPath = resolve(packageRoot, "src/runtime/components/index.ts");
	const watchedFiles = new Set<string>([barrelPath]);
	const warnings: string[] = [];

	let sourceFile: SourceFile;
	try {
		sourceFile = parseSourceFile(barrelPath);
	} catch (error) {
		warnings.push(
			`Could not read component barrel "${barrelPath}": ${String(error)}`,
		);
		return { barrelPath, docs: [], watchedFiles: [...watchedFiles], warnings };
	}

	const docs: DiscoveredComponentDoc[] = [];

	for (const statement of sourceFile.program.body) {
		// Only `export { ... } from "./module"` re-exports of values.
		if (statement.type !== "ExportNamedDeclaration") continue;
		if (statement.exportKind === "type") continue;
		if (!statement.source) continue;

		const moduleSpecifier = statement.source.value;
		const modulePath = resolveSourceFile(
			resolve(dirname(barrelPath), moduleSpecifier),
		);
		if (!modulePath) {
			warnings.push(
				`Could not resolve component module "${moduleSpecifier}" from "${barrelPath}".`,
			);
			continue;
		}

		watchedFiles.add(modulePath);

		for (const specifier of statement.specifiers) {
			if (specifier.exportKind === "type") continue;
			const exportedName = moduleExportNameText(specifier.exported);
			if (!isPublicComponentName(exportedName)) continue;

			try {
				const doc = extractComponentDoc({
					modulePath,
					componentName: exportedName,
					localName: moduleExportNameText(specifier.local),
				});
				docs.push({
					componentName: exportedName,
					modulePath,
					publicModuleSpecifier: "@honeydeck/honeydeck/components",
					...doc,
				});
			} catch (error) {
				warnings.push(
					`Could not inspect docs for component "${exportedName}": ${String(error)}`,
				);
			}
		}
	}

	return {
		barrelPath,
		docs,
		watchedFiles: [...watchedFiles],
		warnings,
	};
}

function isPublicComponentName(name: string): boolean {
	if (COMPONENT_DOC_EXPORT_EXCLUSIONS.has(name)) return false;
	return /^[A-Z]/.test(name);
}

function resolveSourceFile(basePath: string): string | null {
	if (existsSync(basePath) && extname(basePath)) return basePath;

	for (const extension of SOURCE_EXTENSIONS) {
		const candidate = `${basePath}${extension}`;
		if (existsSync(candidate)) return candidate;
	}

	if (existsSync(basePath) && !extname(basePath)) {
		for (const extension of SOURCE_EXTENSIONS) {
			const candidate = resolve(basePath, `index${extension}`);
			if (existsSync(candidate)) return candidate;
		}
	}

	return existsSync(basePath) ? basePath : null;
}

function extractComponentDoc({
	modulePath,
	componentName,
	localName,
}: {
	modulePath: string;
	componentName: string;
	localName: string;
}): { markdown: string; props: ComponentPropDoc[] } {
	const sourceFile = parseSourceFile(modulePath);
	const component = findComponentDeclaration(sourceFile, localName);
	if (!component)
		throw new Error(`exported component "${localName}" not found`);

	const markdown =
		leadingJSDocDescriptions(sourceFile, component.docStart).at(-1) ||
		`Public docs for \`${componentName}\` have not been written yet.`;
	const propsParam = component.params[0];
	const propTypeName = getPropTypeName(propsParam) ?? `${componentName}Props`;
	const defaults = collectParameterDefaults(sourceFile, propsParam);
	const props = extractProps(sourceFile, propTypeName, defaults);

	return { markdown, props };
}

type ComponentDeclaration = {
	/** Parameters of the component function; empty for non-function exports. */
	params: ParamPattern[];
	/** Where the component's JSDoc comment ends up: before the exported statement. */
	docStart: number;
};

/**
 * Finds an exported `function Name()` or `const Name = ...` declaration.
 */
function findComponentDeclaration(
	sourceFile: SourceFile,
	name: string,
): ComponentDeclaration | null {
	for (const { node, exported, start } of topLevelDeclarations(sourceFile)) {
		if (!exported) continue;

		if (
			(node.type === "FunctionDeclaration" ||
				node.type === "TSDeclareFunction") &&
			node.id?.name === name
		) {
			return { params: node.params, docStart: start };
		}

		if (node.type !== "VariableDeclaration") continue;

		for (const declarator of node.declarations) {
			if (declarator.id.type !== "Identifier" || declarator.id.name !== name)
				continue;
			const fn = functionInitializer(declarator);
			return { params: fn?.params ?? [], docStart: start };
		}
	}

	return null;
}

function functionInitializer(
	declarator: VariableDeclarator,
): FunctionNode | ArrowFunctionExpression | null {
	const init = declarator.init;
	if (
		init &&
		(init.type === "ArrowFunctionExpression" ||
			init.type === "FunctionExpression")
	)
		return init;
	return null;
}

/** The param pattern without a `= defaultValue` wrapper, e.g. `{ a }: Props`. */
function unwrapParam(
	param: ParamPattern | undefined,
): ParamPattern | BindingPattern | undefined {
	return param?.type === "AssignmentPattern" ? param.left : param;
}

/** `Props` in `function X(props: Props)`. */
function getPropTypeName(param: ParamPattern | undefined): string | null {
	const pattern = unwrapParam(param);
	if (!pattern || pattern.type === "TSParameterProperty") return null;
	const type = pattern.typeAnnotation?.typeAnnotation;
	if (type?.type === "TSTypeReference" && type.typeName.type === "Identifier")
		return type.typeName.name;
	return null;
}

/** Defaults written in a destructured props parameter, e.g. `{ at = 1 }`. */
function collectParameterDefaults(
	sourceFile: SourceFile,
	param: ParamPattern | undefined,
): Map<string, string> {
	const defaults = new Map<string, string>();
	const pattern = unwrapParam(param);
	if (pattern?.type !== "ObjectPattern") return defaults;

	for (const property of pattern.properties) {
		if (property.type !== "Property") continue;
		if (property.value.type !== "AssignmentPattern") continue;
		const name = propertyKeyText(property.key, property.computed);
		if (!name) continue;
		defaults.set(name, nodeText(sourceFile, property.value.right));
	}

	return defaults;
}

function extractProps(
	sourceFile: SourceFile,
	typeName: string,
	defaults: Map<string, string>,
): ComponentPropDoc[] {
	const declaration = findTypeDeclaration(sourceFile, typeName);
	if (!declaration) return [];

	const members =
		declaration.type === "TSInterfaceDeclaration"
			? declaration.body.body
			: typeMembers(sourceFile, declaration.typeAnnotation);

	return members.flatMap((member) => {
		if (member.type !== "TSPropertySignature") return [];
		const name = propertyKeyText(member.key, member.computed);
		if (!name) return [];

		const type = member.typeAnnotation?.typeAnnotation;
		const doc: ComponentPropDoc = {
			name,
			type: type ? nodeText(sourceFile, type) : "unknown",
			required: !member.optional,
			description:
				leadingJSDocDescriptions(sourceFile, member.start).at(-1) ?? "",
		};
		const defaultValue = defaults.get(name);
		if (defaultValue !== undefined) doc.defaultValue = defaultValue;
		return [doc];
	});
}

/**
 * Members of `{ ... }` or `A & { ... } & B`, following same-file type
 * references in intersections.
 */
function typeMembers(sourceFile: SourceFile, type: TSType): TSSignature[] {
	if (type.type === "TSTypeLiteral") return type.members;
	if (type.type !== "TSIntersectionType") return [];

	return type.types.flatMap((part) => {
		if (part.type === "TSTypeLiteral") return part.members;
		if (part.type !== "TSTypeReference" || part.typeName.type !== "Identifier")
			return [];

		const referenced = findTypeDeclaration(sourceFile, part.typeName.name);
		if (!referenced) return [];
		if (referenced.type === "TSInterfaceDeclaration")
			return referenced.body.body;
		return typeMembers(sourceFile, referenced.typeAnnotation);
	});
}

function findTypeDeclaration(
	sourceFile: SourceFile,
	typeName: string,
): TSInterfaceDeclaration | TSTypeAliasDeclaration | null {
	for (const { node } of topLevelDeclarations(sourceFile)) {
		if (
			(node.type === "TSInterfaceDeclaration" ||
				node.type === "TSTypeAliasDeclaration") &&
			node.id.name === typeName
		)
			return node;
	}
	return null;
}
