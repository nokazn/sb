import type {
  Argument,
  ArrayExpressionElement,
  CallExpression,
  ConditionalExpression,
  Expression,
  JSXAttribute,
  JSXAttributeItem,
  JSXOpeningElement,
  LogicalExpression,
  ObjectExpression,
  ObjectPropertyKind,
  Program,
  Statement,
  TemplateLiteral,
  VariableDeclaration,
  VariableDeclarator,
} from "oxc-parser";

/** A string in the code that holds classes. */
export type ClassList = {
  /** Where the text between the quotes starts and ends in the source. */
  readonly start: number;
  readonly end: number;
  /** Set for an object key without quotes, such as `rounded`. Another class may need the quotes. */
  readonly unquoted?: true;
  /** Set for a piece of a template string with values in it, and for a key such as `{ flex }`. It is read, but never written. */
  readonly partial?: true;
  /** What has to hold for the classes to apply, as code such as `elevated` or `variant: danger`. */
  readonly conditions: readonly string[];
};

/** Functions that only join the classes they are given. */
const joinFunctions = new Set(["classNames", "clsx", "cn", "cx", "twJoin", "twMerge"]);

const cvaModule = "class-variance-authority";
const cvaFunction = "cva";

/** The names under which `cva()` takes classes for a variant or from a caller. */
const classProps = { class: "class", className: "className" } as const;

const logicalOperator = {
  and: "&&",
  nullish: "??",
} as const satisfies Record<string, LogicalExpression["operator"]>;

const declarationKind = { const: "const" } as const satisfies Record<
  string,
  VariableDeclaration["kind"]
>;

type Context = {
  readonly source: string;
  /** The `cva()` calls of the module by the name of the constant they are assigned to. */
  readonly cvaCalls: ReadonlyMap<string, CallExpression>;
};

type Value = Expression | Argument | ArrayExpressionElement;

const textOf = ({ source }: Context, { start, end }: { start: number; end: number }) =>
  source.slice(start, end);

const isCallOf = (node: Expression | null, names: ReadonlySet<string>): node is CallExpression =>
  node?.type === "CallExpression" &&
  node.callee.type === "Identifier" &&
  names.has(node.callee.name);

const cvaNamesIn = (node: Statement): readonly string[] =>
  node.type === "ImportDeclaration" && node.source.value === cvaModule
    ? node.specifiers.flatMap((specifier) =>
        specifier.type === "ImportSpecifier" &&
        specifier.imported.type === "Identifier" &&
        specifier.imported.name === cvaFunction
          ? [specifier.local.name]
          : [],
      )
    : [];

const constantsIn = (node: Statement): readonly VariableDeclarator[] => {
  const declaration = node.type === "ExportNamedDeclaration" ? node.declaration : node;
  return declaration?.type === "VariableDeclaration" && declaration.kind === declarationKind.const
    ? declaration.declarations
    : [];
};

const findCvaCalls = ({ body }: Program): ReadonlyMap<string, CallExpression> => {
  const names = new Set(body.flatMap(cvaNamesIn));
  return new Map(
    body
      .flatMap(constantsIn)
      .flatMap(({ id, init }) =>
        id.type === "Identifier" && isCallOf(init, names) ? [[id.name, init] as const] : [],
      ),
  );
};

/** The value without the TypeScript around it, as in `"p-4" as const`. */
const withoutTypes = (value: Value | undefined): Value | undefined =>
  value?.type === "TSAsExpression" ||
  value?.type === "TSSatisfiesExpression" ||
  value?.type === "TSNonNullExpression"
    ? withoutTypes(value.expression)
    : value;

const entryOf = (property: ObjectPropertyKind): readonly (readonly [string, Expression])[] => {
  if (property.type !== "Property" || property.computed) {
    return [];
  }
  const { key, value } = property;
  if (key.type === "Identifier") {
    return [[key.name, value]];
  }
  return key.type === "Literal" ? [[String(key.value), value]] : [];
};

/** The properties of an object literal whose names are written out, by name. */
const propertiesOf = (value: Value | undefined): ReadonlyMap<string, Expression> => {
  const object = withoutTypes(value);
  return new Map(object?.type === "ObjectExpression" ? object.properties.flatMap(entryOf) : []);
};

const classIn = (properties: ReadonlyMap<string, Expression>): Expression | undefined =>
  properties.get(classProps.class) ?? properties.get(classProps.className);

/** The class lists of `{ "shadow-md": elevated }`, where the keys are the classes. */
const readKeys = (
  object: ObjectExpression,
  conditions: readonly string[],
  context: Context,
): readonly ClassList[] =>
  object.properties.flatMap((property): readonly ClassList[] => {
    if (property.type !== "Property" || property.computed) {
      return [];
    }
    const { key, value } = property;
    const keyConditions = [...conditions, textOf(context, value)];
    if (property.shorthand) {
      return [{ start: key.start, end: key.end, conditions: keyConditions, partial: true }];
    }
    return key.type === "Identifier"
      ? [{ start: key.start, end: key.end, conditions: keyConditions, unquoted: true }]
      : readValue(key.type === "Literal" ? key : undefined, keyConditions, context);
  });

const readCva = (
  { arguments: [base, config] }: CallExpression,
  conditions: readonly string[],
  context: Context,
): readonly ClassList[] => {
  const settings = propertiesOf(config);
  const variants = [...propertiesOf(settings.get("variants"))].flatMap(([variant, options]) =>
    [...propertiesOf(options)].flatMap(([option, value]) =>
      readValue(value, [...conditions, `${variant}: ${option}`], context),
    ),
  );
  const compound = withoutTypes(settings.get("compoundVariants"));
  const compounds = (compound?.type === "ArrayExpression" ? compound.elements : []).flatMap(
    (element) => {
      const properties = propertiesOf(element ?? undefined);
      const selectors = [...properties].flatMap(([name, value]) =>
        Object.hasOwn(classProps, name) ? [] : [`${name}: ${textOf(context, value)}`],
      );
      return readValue(classIn(properties), [...conditions, ...selectors], context);
    },
  );
  return [...readValue(base, conditions, context), ...variants, ...compounds];
};

const readCall = (
  call: CallExpression,
  conditions: readonly string[],
  context: Context,
): readonly ClassList[] => {
  const name = call.callee.type === "Identifier" ? call.callee.name : "";
  if (joinFunctions.has(name)) {
    return call.arguments.flatMap((argument) => readValue(argument, conditions, context));
  }
  const cva = context.cvaCalls.get(name);
  if (!cva) {
    return [];
  }
  const props = propertiesOf(call.arguments[0]);
  return [...readCva(cva, conditions, context), ...readValue(classIn(props), conditions, context)];
};

const readLogical = (
  { operator, left, right }: LogicalExpression,
  conditions: readonly string[],
  context: Context,
): readonly ClassList[] => {
  const condition = textOf(context, left);
  if (operator === logicalOperator.and) {
    return readValue(right, [...conditions, condition], context);
  }
  const fallback =
    operator === logicalOperator.nullish ? `(${condition}) == null` : `!(${condition})`;
  return [
    ...readValue(left, conditions, context),
    ...readValue(right, [...conditions, fallback], context),
  ];
};

const readConditional = (
  { test, consequent, alternate }: ConditionalExpression,
  conditions: readonly string[],
  context: Context,
): readonly ClassList[] => {
  const condition = textOf(context, test);
  return [
    ...readValue(consequent, [...conditions, condition], context),
    ...readValue(alternate, [...conditions, `!(${condition})`], context),
  ];
};

const readLiteral = (
  { start, end, value }: Extract<Value, { type: "Literal" }>,
  conditions: readonly string[],
): readonly ClassList[] =>
  typeof value === "string" ? [{ start: start + 1, end: end - 1, conditions }] : [];

/** The class lists in a value inside a template string. */
const readPiece = (
  value: Value,
  conditions: readonly string[],
  context: Context,
): readonly ClassList[] =>
  readValue(value, conditions, context).map(({ start, end, conditions: needed }) => ({
    start,
    end,
    conditions: needed,
    partial: true,
  }));

const readTemplate = (
  { start, end, expressions, quasis }: TemplateLiteral,
  conditions: readonly string[],
  context: Context,
): readonly ClassList[] => {
  if (expressions.length === 0) {
    return [{ start: start + 1, end: end - 1, conditions }];
  }
  // In TypeScript files the parser counts the delimiters, such as `}` and `${`, as part of a piece.
  const delimiters = quasis[0]?.start === start ? { before: 1, after: "${".length } : undefined;
  const pieces = quasis.map((quasi): ClassList => ({
    start: quasi.start + (delimiters?.before ?? 0),
    end: quasi.end - (quasi.tail ? (delimiters?.before ?? 0) : (delimiters?.after ?? 0)),
    partial: true,
    conditions,
  }));
  return [
    ...pieces,
    ...expressions.flatMap((expression) => readPiece(expression, conditions, context)),
  ];
};

/** The class lists written out in a value. Parts computed in another way are left out. */
const readValue = (
  typedValue: Value | undefined,
  conditions: readonly string[],
  context: Context,
): readonly ClassList[] => {
  const value = withoutTypes(typedValue);
  switch (value?.type) {
    case "Literal":
      return readLiteral(value, conditions);
    case "TemplateLiteral":
      return readTemplate(value, conditions, context);
    case "LogicalExpression":
      return readLogical(value, conditions, context);
    case "ConditionalExpression":
      return readConditional(value, conditions, context);
    case "ArrayExpression":
      return value.elements.flatMap((element) => readValue(element, conditions, context));
    case "ObjectExpression":
      return readKeys(value, conditions, context);
    case "CallExpression":
      return readCall(value, conditions, context);
    default:
      return [];
  }
};

const isClassName = (attribute: JSXAttributeItem): attribute is JSXAttribute =>
  attribute.type === "JSXAttribute" &&
  attribute.name.type === "JSXIdentifier" &&
  attribute.name.name === classProps.className;

export const findClassNameAttribute = ({
  attributes,
}: JSXOpeningElement): JSXAttribute | undefined => attributes.findLast(isClassName);

/**
 * The class lists that an element's `className` is made of, in the order of the code: plain
 * strings, the arguments of functions such as `cn()`, and the variants of a `cva()` in the same
 * module.
 */
export const readClassLists = (
  source: string,
  program: Program,
  { value }: JSXAttribute,
): readonly ClassList[] => {
  const context: Context = { source, cvaCalls: findCvaCalls(program) };
  if (value?.type === "JSXExpressionContainer") {
    return value.expression.type === "JSXEmptyExpression"
      ? []
      : readValue(value.expression, [], context);
  }
  return value?.type === "Literal" ? readValue(value, [], context) : [];
};
