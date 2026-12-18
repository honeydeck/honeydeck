import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import {
	dirname,
	extname,
	isAbsolute,
	relative,
	resolve,
	sep,
} from "node:path";
import {
	type ExportDefaultDeclaration,
	type Expression,
	type ObjectExpression,
	type ObjectProperty,
	type ObjectPropertyKind,
	type SpreadElement,
	type StaticMemberExpression,
	type TSType,
	type TSTypeAliasDeclaration,
	type TSTypeName,
	type TSTypeReference,
	Visitor,
} from "oxc-parser";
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

type ImportBinding = {
	moduleSpecifier: string;
	importedName: "default" | string;
};

type StaticDemoMetadata = {
	mdx?: string;
	dynamicMdx?: boolean;
};

export type LayoutPropDoc = {
	name: string;
	type: string;
	required: boolean;
	description: string;
};

export type DiscoveredLayoutDemo = {
	layoutName: string;
	modulePath: string;
	publicModuleSpecifier: string;
	demoMetadata?: StaticDemoMetadata;
	propDocs: LayoutPropDoc[];
};

export type LayoutDemoCrawlResult = {
	mapPath: string | null;
	demos: DiscoveredLayoutDemo[];
	watchedFiles: string[];
	warnings: string[];
};

export type ResolveLayoutMapOptions = {
	entryPath: string;
	packageRoot: string;
	layoutSpecifier: string;
};

export function resolveLayoutMapPath({
	entryPath,
	packageRoot,
	layoutSpecifier,
}: ResolveLayoutMapOptions): string | null {
	const specifier = layoutSpecifier.trim();

	if (!specifier) {
		return resolve(packageRoot, "src/layouts/index.ts");
	}

	if (specifier === "@honeydeck/honeydeck/layouts") {
		return resolve(packageRoot, "src/layouts/index.ts");
	}

	if (specifier === "@honeydeck/honeydeck/layouts/clean") {
		return resolve(packageRoot, "src/layouts/clean/index.ts");
	}

	if (specifier === "@honeydeck/honeydeck/layouts/bee") {
		return resolve(packageRoot, "src/layouts/bee/index.ts");
	}

	if (specifier.startsWith("./") || specifier.startsWith("../")) {
		return resolveSourceFile(resolve(dirname(entryPath), specifier));
	}

	try {
		const requireFromDeck = createRequire(
			resolve(dirname(entryPath), "__honeydeck_resolve__.js"),
		);
		return resolveSourceFile(requireFromDeck.resolve(specifier));
	} catch {
		return null;
	}
}

export function crawlLayoutDemos(
	options: ResolveLayoutMapOptions,
): LayoutDemoCrawlResult {
	const mapPath = resolveLayoutMapPath(options);
	const context: CrawlContext = {
		...options,
		watchedFiles: new Set<string>(),
		warnings: [],
		visitedMaps: new Set<string>(),
	};

	if (!mapPath) {
		context.warnings.push(
			`Could not resolve layout map "${options.layoutSpecifier || "@honeydeck/honeydeck/layouts"}" for demo discovery.`,
		);
		return {
			mapPath: null,
			demos: [],
			watchedFiles: [],
			warnings: context.warnings,
		};
	}

	const demos = crawlLayoutMapFile(mapPath, context);
	return {
		mapPath,
		demos,
		watchedFiles: [...context.watchedFiles],
		warnings: context.warnings,
	};
}

type CrawlContext = ResolveLayoutMapOptions & {
	watchedFiles: Set<string>;
	warnings: string[];
	visitedMaps: Set<string>;
};

function crawlLayoutMapFile(
	mapPath: string,
	context: CrawlContext,
): DiscoveredLayoutDemo[] {
	if (context.visitedMaps.has(mapPath)) return [];
	context.visitedMaps.add(mapPath);
	context.watchedFiles.add(mapPath);

	let sourceFile: SourceFile;
	try {
		sourceFile = parseSourceFile(mapPath);
	} catch (error) {
		context.warnings.push(
			`Could not read layout map "${mapPath}": ${String(error)}`,
		);
		return [];
	}

	const bindings = collectImportBindings(sourceFile);
	const exportObject = findDefaultExportObject(sourceFile);

	if (!exportObject) {
		context.warnings.push(
			`Could not statically read default export object from layout map "${mapPath}".`,
		);
		return [];
	}

	const demos: DiscoveredLayoutDemo[] = [];

	for (const property of exportObject.properties) {
		if (property.type === "SpreadElement") {
			demos.push(...crawlSpreadLayoutMap(property, bindings, mapPath, context));
			continue;
		}

		if (!isValueProperty(property)) continue;

		const layoutName = getLayoutName(property);
		if (!layoutName) continue;

		const reference = resolveLayoutModuleReference({
			property,
			layoutName,
			bindings,
			mapPath,
			context,
		});
		if (!reference) continue;

		const { modulePath, publicModuleSpecifier } = reference;

		let demoMetadata: StaticDemoMetadata | undefined;
		try {
			demoMetadata = extractDemoMetadata(modulePath);
		} catch (error) {
			context.warnings.push(
				`Could not inspect demo for layout "${layoutName}": ${String(error)}`,
			);
		}

		const propDocs = extractLayoutPropDocs(modulePath, context.packageRoot);
		demos.push({
			layoutName,
			modulePath,
			publicModuleSpecifier,
			demoMetadata,
			propDocs,
		});
	}

	return demos;
}

function crawlSpreadLayoutMap(
	property: SpreadElement,
	bindings: Map<string, ImportBinding>,
	mapPath: string,
	context: CrawlContext,
): DiscoveredLayoutDemo[] {
	const expression = unwrapExpression(property.argument);
	if (expression.type !== "Identifier") {
		context.warnings.push(
			`Spread layout map in "${mapPath}" is dynamic; demo auto-discovery skipped for that spread.`,
		);
		return [];
	}

	const binding = bindings.get(expression.name);
	if (!binding) {
		context.warnings.push(
			`Spread layout map "${expression.name}" in "${mapPath}" is not a static import; demo auto-discovery skipped for that spread.`,
		);
		return [];
	}

	if (binding.importedName !== "default") {
		context.warnings.push(
			`Spread layout map "${expression.name}" in "${mapPath}" is not a default import; demo auto-discovery skipped for that spread.`,
		);
		return [];
	}

	const spreadMapPath = resolveImportedModule(
		mapPath,
		binding.moduleSpecifier,
		context.packageRoot,
	);
	if (!spreadMapPath) {
		context.warnings.push(
			`Could not resolve spread layout map "${binding.moduleSpecifier}" from "${mapPath}".`,
		);
		return [];
	}

	return crawlLayoutMapFile(spreadMapPath, context);
}

export function toFsImportSpecifier(path: string): string {
	return `/@fs/${normalizePath(path)}`;
}

function collectImportBindings(
	sourceFile: SourceFile,
): Map<string, ImportBinding> {
	const bindings = new Map<string, ImportBinding>();

	for (const statement of sourceFile.program.body) {
		if (statement.type !== "ImportDeclaration") continue;

		const moduleSpecifier = statement.source.value;
		for (const specifier of statement.specifiers) {
			if (specifier.type === "ImportDefaultSpecifier") {
				bindings.set(specifier.local.name, {
					moduleSpecifier,
					importedName: "default",
				});
			}
			if (specifier.type === "ImportSpecifier") {
				bindings.set(specifier.local.name, {
					moduleSpecifier,
					importedName: moduleExportNameText(specifier.imported),
				});
			}
		}
	}

	return bindings;
}

function findDefaultExportObject(
	sourceFile: SourceFile,
): ObjectExpression | null {
	const variables = new Map<string, Expression>();
	const declarations = topLevelDeclarations(sourceFile);

	for (const { node } of declarations) {
		if (node.type !== "VariableDeclaration") continue;
		for (const declarator of node.declarations) {
			if (declarator.id.type === "Identifier" && declarator.init) {
				variables.set(declarator.id.name, declarator.init);
			}
		}
	}

	for (const statement of sourceFile.program.body) {
		let exported: Expression | null = null;
		if (statement.type === "TSExportAssignment")
			exported = statement.expression;
		if (
			statement.type === "ExportDefaultDeclaration" &&
			isExpression(statement.declaration)
		)
			exported = statement.declaration;
		if (!exported) continue;

		const expression = unwrapExpression(exported);
		if (expression.type === "ObjectExpression") return expression;
		if (expression.type === "Identifier") {
			const initializer = variables.get(expression.name);
			const unwrapped = initializer ? unwrapExpression(initializer) : null;
			if (unwrapped?.type === "ObjectExpression") return unwrapped;
		}
	}

	return null;
}

/** `export default` also accepts declarations; only expressions are maps. */
function isExpression(
	node: ExportDefaultDeclaration["declaration"],
): node is Expression {
	return (
		node.type !== "FunctionDeclaration" &&
		node.type !== "TSDeclareFunction" &&
		node.type !== "ClassDeclaration" &&
		node.type !== "TSInterfaceDeclaration"
	);
}

/** Strips `as`, `satisfies`, `<T>` assertions, and parentheses. */
function unwrapExpression(expression: Expression): Expression {
	let current = expression;
	while (
		current.type === "TSAsExpression" ||
		current.type === "TSSatisfiesExpression" ||
		current.type === "ParenthesizedExpression" ||
		current.type === "TSTypeAssertion"
	) {
		current = current.expression;
	}
	return current;
}

/** `layouts.Name`; computed `layouts["Name"]` and private `#name` do not count. */
function isStaticMemberExpression(
	expression: Expression,
): expression is StaticMemberExpression {
	return (
		expression.type === "MemberExpression" &&
		!expression.computed &&
		expression.property.type === "Identifier"
	);
}

/** `name: value` or shorthand `name`; not methods, accessors, or spreads. */
function isValueProperty(
	property: ObjectPropertyKind,
): property is ObjectProperty {
	return (
		property.type === "Property" && property.kind === "init" && !property.method
	);
}

function getLayoutName(property: ObjectProperty): string | null {
	return propertyKeyText(property.key, property.computed);
}

type LayoutModuleReference = Pick<
	DiscoveredLayoutDemo,
	"modulePath" | "publicModuleSpecifier"
>;

function resolveLayoutModuleReference({
	property,
	layoutName,
	bindings,
	mapPath,
	context,
}: {
	property: ObjectProperty;
	layoutName: string;
	bindings: Map<string, ImportBinding>;
	mapPath: string;
	context: CrawlContext;
}): LayoutModuleReference | null {
	const value = unwrapExpression(property.value);

	if (value.type === "Identifier") {
		return resolveImportedLayoutReference(
			value.name,
			layoutName,
			bindings,
			mapPath,
			context,
		);
	}

	if (isStaticMemberExpression(value)) {
		return resolveLayoutMapMemberReference(
			value,
			layoutName,
			bindings,
			mapPath,
			context,
		);
	}

	context.warnings.push(
		`Layout "${layoutName}" is not backed by a static import; demo auto-discovery skipped.`,
	);
	return null;
}

function resolveImportedLayoutReference(
	localName: string,
	layoutName: string,
	bindings: Map<string, ImportBinding>,
	mapPath: string,
	context: CrawlContext,
): LayoutModuleReference | null {
	const binding = bindings.get(localName);
	if (!binding) {
		context.warnings.push(
			`Layout "${layoutName}" is not backed by a static import; demo auto-discovery skipped.`,
		);
		return null;
	}

	const importedModulePath = resolveImportedModule(
		mapPath,
		binding.moduleSpecifier,
		context.packageRoot,
	);
	if (!importedModulePath) {
		context.warnings.push(
			`Could not resolve layout module "${binding.moduleSpecifier}" for layout "${layoutName}".`,
		);
		return null;
	}

	context.watchedFiles.add(importedModulePath);
	const modulePath =
		binding.importedName === "default"
			? importedModulePath
			: (resolveNamedExportModulePath(
					importedModulePath,
					binding.importedName,
					context.packageRoot,
					context.watchedFiles,
				) ?? importedModulePath);
	context.watchedFiles.add(modulePath);

	return {
		modulePath,
		publicModuleSpecifier: toPublicSpecifier({
			entryPath: context.entryPath,
			packageRoot: context.packageRoot,
			mapPath,
			modulePath,
			originalSpecifier: binding.moduleSpecifier,
		}),
	};
}

function resolveLayoutMapMemberReference(
	memberExpression: StaticMemberExpression,
	layoutName: string,
	bindings: Map<string, ImportBinding>,
	mapPath: string,
	context: CrawlContext,
): LayoutModuleReference | null {
	const mapIdentifier = unwrapExpression(memberExpression.object);
	if (mapIdentifier.type !== "Identifier") {
		context.warnings.push(
			`Layout "${layoutName}" is not backed by a static import; demo auto-discovery skipped.`,
		);
		return null;
	}

	const binding = bindings.get(mapIdentifier.name);
	if (!binding) {
		context.warnings.push(
			`Layout "${layoutName}" references layout map "${mapIdentifier.name}" without a static import; demo auto-discovery skipped.`,
		);
		return null;
	}

	if (binding.importedName !== "default") {
		context.warnings.push(
			`Layout "${layoutName}" references layout map "${mapIdentifier.name}", but only default-imported layout maps can be inspected.`,
		);
		return null;
	}

	const memberMapPath = resolveImportedModule(
		mapPath,
		binding.moduleSpecifier,
		context.packageRoot,
	);
	if (!memberMapPath) {
		context.warnings.push(
			`Could not resolve layout map "${binding.moduleSpecifier}" for layout "${layoutName}".`,
		);
		return null;
	}

	const memberName = memberExpression.property.name;
	const lookupContext = {
		...context,
		visitedMaps: new Set<string>(),
	};
	const reference = crawlLayoutMapFile(memberMapPath, lookupContext).find(
		(demo) => demo.layoutName === memberName,
	);

	if (!reference) {
		context.warnings.push(
			`Could not statically find layout "${memberName}" in layout map "${binding.moduleSpecifier}" for layout "${layoutName}".`,
		);
	}

	return reference ?? null;
}

function resolveNamedExportModulePath(
	modulePath: string,
	exportedName: string,
	packageRoot: string,
	watchedFiles?: Set<string>,
	visited = new Set<string>(),
): string | null {
	const visitKey = `${modulePath}#${exportedName}`;
	if (visited.has(visitKey)) return null;
	visited.add(visitKey);
	watchedFiles?.add(modulePath);

	let sourceFile: SourceFile;
	try {
		sourceFile = parseSourceFile(modulePath);
	} catch {
		return null;
	}

	for (const statement of sourceFile.program.body) {
		// `export * from "./module"`
		if (statement.type === "ExportAllDeclaration") {
			if (statement.exported) continue;

			const starModulePath = resolveImportedModule(
				modulePath,
				statement.source.value,
				packageRoot,
			);
			if (!starModulePath) continue;
			watchedFiles?.add(starModulePath);
			const resolved = resolveNamedExportModulePath(
				starModulePath,
				exportedName,
				packageRoot,
				watchedFiles,
				visited,
			);
			if (resolved) return resolved;
			continue;
		}

		// `export { ... }` and `export { ... } from "./module"`
		if (statement.type !== "ExportNamedDeclaration" || statement.declaration)
			continue;

		for (const specifier of statement.specifiers) {
			if (moduleExportNameText(specifier.exported) !== exportedName) continue;
			const localName = moduleExportNameText(specifier.local);

			if (statement.source) {
				const importedModulePath = resolveImportedModule(
					modulePath,
					statement.source.value,
					packageRoot,
				);
				if (!importedModulePath) return null;
				watchedFiles?.add(importedModulePath);

				if (localName === "default") return importedModulePath;

				return (
					resolveNamedExportModulePath(
						importedModulePath,
						localName,
						packageRoot,
						watchedFiles,
						visited,
					) ?? importedModulePath
				);
			}

			const binding = collectImportBindings(sourceFile).get(localName);
			if (!binding) return modulePath;

			const importedModulePath = resolveImportedModule(
				modulePath,
				binding.moduleSpecifier,
				packageRoot,
			);
			if (!importedModulePath) return null;
			if (binding.importedName === "default") return importedModulePath;

			watchedFiles?.add(importedModulePath);
			return (
				resolveNamedExportModulePath(
					importedModulePath,
					binding.importedName,
					packageRoot,
					watchedFiles,
					visited,
				) ?? importedModulePath
			);
		}
	}

	// `export function Name`, `export class Name`, `export const Name`
	for (const { node, exported } of topLevelDeclarations(sourceFile)) {
		if (!exported) continue;
		if (
			(node.type === "FunctionDeclaration" ||
				node.type === "TSDeclareFunction" ||
				node.type === "ClassDeclaration") &&
			node.id?.name === exportedName
		) {
			return modulePath;
		}

		if (node.type === "VariableDeclaration") {
			for (const declarator of node.declarations) {
				if (
					declarator.id.type === "Identifier" &&
					declarator.id.name === exportedName
				)
					return modulePath;
			}
		}
	}

	return null;
}

function resolveImportedModule(
	fromFile: string,
	specifier: string,
	packageRoot: string,
): string | null {
	if (specifier === "@honeydeck/honeydeck/layouts") {
		return resolve(packageRoot, "src/layouts/index.ts");
	}

	if (specifier === "@honeydeck/honeydeck/layouts/clean") {
		return resolve(packageRoot, "src/layouts/clean/index.ts");
	}

	if (specifier === "@honeydeck/honeydeck/layouts/bee") {
		return resolve(packageRoot, "src/layouts/bee/index.ts");
	}

	if (specifier.startsWith("@honeydeck/honeydeck/layouts/clean/")) {
		const layoutName = specifier.slice(
			"@honeydeck/honeydeck/layouts/clean/".length,
		);
		const builtInPath =
			layoutName === "Image"
				? resolve(packageRoot, "src/layouts/clean/Image/Image.tsx")
				: resolve(packageRoot, `src/layouts/clean/${layoutName}.tsx`);
		return resolveSourceFile(builtInPath);
	}

	if (specifier.startsWith("@honeydeck/honeydeck/layouts/bee/")) {
		const layoutName = specifier.slice(
			"@honeydeck/honeydeck/layouts/bee/".length,
		);
		const builtInPath =
			layoutName === "Image"
				? resolve(packageRoot, "src/layouts/bee/Image/Image.tsx")
				: resolve(packageRoot, `src/layouts/bee/${layoutName}.tsx`);
		return resolveSourceFile(builtInPath);
	}

	if (specifier.startsWith("@honeydeck/honeydeck/layouts/")) {
		const layoutName = specifier.slice("@honeydeck/honeydeck/layouts/".length);
		const builtInPath =
			layoutName === "Image"
				? resolve(packageRoot, "src/layouts/clean/Image/Image.tsx")
				: resolve(packageRoot, `src/layouts/clean/${layoutName}.tsx`);
		return resolveSourceFile(builtInPath);
	}

	if (specifier.startsWith("./") || specifier.startsWith("../")) {
		return resolveSourceFile(resolve(dirname(fromFile), specifier));
	}

	if (specifier.startsWith("/@fs/"))
		return resolveSourceFile(specifier.slice("/@fs/".length));
	if (isAbsolute(specifier)) return resolveSourceFile(specifier);

	try {
		const requireFromMap = createRequire(fromFile);
		return resolveSourceFile(requireFromMap.resolve(specifier));
	} catch {
		return null;
	}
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

function extractDemoMetadata(
	modulePath: string,
): StaticDemoMetadata | undefined {
	const sourceFile = parseSourceFile(modulePath);
	const demoInitializer = findExportedDemoInitializer(sourceFile);
	if (!demoInitializer) return undefined;

	const demoObject = unwrapExpression(demoInitializer);
	if (demoObject.type !== "ObjectExpression") return { dynamicMdx: true };

	const result: StaticDemoMetadata = {};

	for (const property of demoObject.properties) {
		// Only `name: value`; shorthand, methods, and spreads are skipped.
		if (!isValueProperty(property) || property.shorthand) continue;
		const name = propertyKeyText(property.key, property.computed);
		if (!name) continue;

		const initializer = unwrapExpression(property.value);

		if (name === "mdx") {
			const text = staticPrimitive(initializer);
			if (typeof text === "string") {
				result.mdx = text;
			} else {
				result.dynamicMdx = true;
			}
		}
	}

	return result;
}

function extractLayoutPropDocs(
	modulePath: string,
	packageRoot: string,
): LayoutPropDoc[] {
	let sourceFile: SourceFile;
	try {
		sourceFile = parseSourceFile(modulePath);
	} catch {
		return [];
	}

	const frontmatterType = findFirstLayoutPropsTypeArgument(sourceFile);
	if (!frontmatterType) return [];

	return extractPropDocsFromTypeNode(
		frontmatterType,
		sourceFile,
		modulePath,
		packageRoot,
	);
}

/** `Frontmatter` in the first `LayoutProps<Frontmatter>` in source order. */
function findFirstLayoutPropsTypeArgument(
	sourceFile: SourceFile,
): TSType | null {
	let first: TSTypeReference | null = null;

	new Visitor({
		TSTypeReference(node) {
			if (!node.typeArguments?.params[0]) return;
			if (typeReferenceName(node.typeName) !== "LayoutProps") return;
			// Outer references win over nested ones that start at the same spot.
			if (
				!first ||
				node.start < first.start ||
				(node.start === first.start && node.end > first.end)
			)
				first = node;
		},
	}).visit(sourceFile.program);

	return (first as TSTypeReference | null)?.typeArguments?.params[0] ?? null;
}

function extractPropDocsFromTypeNode(
	typeNode: TSType,
	sourceFile: SourceFile,
	modulePath: string,
	packageRoot: string,
	visited = new Set<string>(),
): LayoutPropDoc[] {
	if (typeNode.type === "TSTypeLiteral") {
		return typeNode.members.flatMap((member) => {
			if (member.type !== "TSPropertySignature") return [];
			const name = propertyKeyText(member.key, member.computed);
			if (!name) return [];

			const type = member.typeAnnotation?.typeAnnotation;
			return [
				{
					name,
					type: normalizeTypeText(
						type ? nodeText(sourceFile, type) : "unknown",
					),
					required: !member.optional,
					description:
						leadingJSDocDescriptions(sourceFile, member.start)[0] ?? "",
				},
			];
		});
	}

	if (typeNode.type === "TSIntersectionType") {
		return dedupePropDocs(
			typeNode.types.flatMap((part) =>
				extractPropDocsFromTypeNode(
					part,
					sourceFile,
					modulePath,
					packageRoot,
					visited,
				),
			),
		);
	}

	if (typeNode.type === "TSTypeReference") {
		const name = typeReferenceName(typeNode.typeName);
		if (!name) return [];

		const localKey = `${modulePath}#${name}`;
		if (visited.has(localKey)) return [];
		visited.add(localKey);

		const localAlias = findTypeAlias(sourceFile, name);
		if (localAlias) {
			return extractPropDocsFromTypeNode(
				localAlias.typeAnnotation,
				sourceFile,
				modulePath,
				packageRoot,
				visited,
			);
		}

		const binding = collectImportBindings(sourceFile).get(name);
		if (!binding) return [];

		const importedModulePath = resolveImportedModule(
			modulePath,
			binding.moduleSpecifier,
			packageRoot,
		);
		if (!importedModulePath) return [];

		let importedSourceFile: SourceFile;
		try {
			importedSourceFile = parseSourceFile(importedModulePath);
		} catch {
			return [];
		}

		const importedName =
			binding.importedName === "default" ? name : binding.importedName;
		const importedAlias = findTypeAlias(importedSourceFile, importedName);
		if (!importedAlias) return [];

		return extractPropDocsFromTypeNode(
			importedAlias.typeAnnotation,
			importedSourceFile,
			importedModulePath,
			packageRoot,
			visited,
		);
	}

	return [];
}

function typeReferenceName(typeName: TSTypeName): string | null {
	if (typeName.type === "Identifier") return typeName.name;
	if (typeName.type === "TSQualifiedName") return typeName.right.name;
	return null;
}

function findTypeAlias(
	sourceFile: SourceFile,
	name: string,
): TSTypeAliasDeclaration | null {
	for (const { node } of topLevelDeclarations(sourceFile)) {
		if (node.type === "TSTypeAliasDeclaration" && node.id.name === name)
			return node;
	}
	return null;
}

function normalizeTypeText(type: string): string {
	return type.replace(/\s+/g, " ").trim();
}

function dedupePropDocs(propDocs: LayoutPropDoc[]): LayoutPropDoc[] {
	const seen = new Set<string>();
	const result: LayoutPropDoc[] = [];

	for (const prop of propDocs) {
		if (seen.has(prop.name)) continue;
		seen.add(prop.name);
		result.push(prop);
	}

	return result;
}

/** The initializer of `export const demo = ...`. */
function findExportedDemoInitializer(
	sourceFile: SourceFile,
): Expression | null {
	for (const { node, exported } of topLevelDeclarations(sourceFile)) {
		if (!exported || node.type !== "VariableDeclaration") continue;

		for (const declarator of node.declarations) {
			if (
				declarator.id.type !== "Identifier" ||
				declarator.id.name !== "demo" ||
				!declarator.init
			)
				continue;
			return declarator.init;
		}
	}

	return null;
}

function staticPrimitive(
	expression: Expression,
): string | number | boolean | undefined {
	if (expression.type === "Literal") {
		const { value } = expression;
		if (
			typeof value === "string" ||
			typeof value === "number" ||
			typeof value === "boolean"
		)
			return value;
		return undefined;
	}
	if (
		expression.type === "TemplateLiteral" &&
		expression.expressions.length === 0
	)
		return expression.quasis[0]?.value.cooked ?? undefined;
	return undefined;
}

function toPublicSpecifier({
	entryPath,
	packageRoot,
	mapPath,
	modulePath,
	originalSpecifier,
}: {
	entryPath: string;
	packageRoot: string;
	mapPath: string;
	modulePath: string;
	originalSpecifier: string;
}): string {
	const builtInLayoutsDir = resolve(packageRoot, "src/layouts");
	const relToBuiltIn = relative(builtInLayoutsDir, modulePath);
	if (!relToBuiltIn.startsWith("..") && !isAbsolute(relToBuiltIn)) {
		const withoutExt = stripExtension(normalizePath(relToBuiltIn));
		const mapRel = stripExtension(
			normalizePath(relative(builtInLayoutsDir, mapPath)),
		);
		const layoutSubpath = withoutExt === "Image/Image" ? "Image" : withoutExt;

		if (withoutExt === "index") return "@honeydeck/honeydeck/layouts";
		if (withoutExt === "clean/index")
			return "@honeydeck/honeydeck/layouts/clean";
		if (withoutExt === "bee/index") return "@honeydeck/honeydeck/layouts/bee";

		if (withoutExt.startsWith("clean/")) {
			const cleanSubpath =
				withoutExt === "clean/Image/Image"
					? "Image"
					: withoutExt.slice("clean/".length);
			if (
				originalSpecifier.startsWith("@honeydeck/honeydeck/layouts/clean") ||
				mapRel.startsWith("clean/")
			) {
				return `@honeydeck/honeydeck/layouts/clean/${cleanSubpath}`;
			}
			return `@honeydeck/honeydeck/layouts/${cleanSubpath}`;
		}

		if (withoutExt.startsWith("bee/")) {
			const beeSubpath =
				withoutExt === "bee/Image/Image"
					? "Image"
					: withoutExt.slice("bee/".length);
			return `@honeydeck/honeydeck/layouts/bee/${beeSubpath}`;
		}

		return `@honeydeck/honeydeck/layouts/bee/${layoutSubpath}`;
	}

	if (
		originalSpecifier.startsWith("./") ||
		originalSpecifier.startsWith("../") ||
		isAbsolute(modulePath)
	) {
		const relToDeck = normalizePath(relative(dirname(entryPath), modulePath));
		const withDot = relToDeck.startsWith(".") ? relToDeck : `./${relToDeck}`;
		return stripExtension(withDot);
	}

	return originalSpecifier;
}

function stripExtension(path: string): string {
	return path.replace(/\.(tsx|ts|jsx|js)$/, "");
}

function normalizePath(path: string): string {
	return path.split(sep).join("/");
}
