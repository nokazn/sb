import type {
  Argument,
  ArrayExpressionElement,
  CallExpression,
  ConditionalExpression,
  Expression,
  JSXAttribute,
  JSXOpeningElement,
  LogicalExpression,
  ObjectExpression,
  Program,
  TemplateLiteral,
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

const cvaImportNames = (program: Program): ReadonlySet<string> =>
  new Set(
    program.body
      .filter((node) => node.type === "ImportDeclaration")
      .filter((node) => node.source.value === cvaModule)
      .flatMap((node) => node.specifiers)
      .filter((node) => node.type === "ImportSpecifier")
      .filter(({ imported }) => imported.type === "Identifier" && imported.name === "cva")
      .map(({ local }) => local.name),
  );

const findCvaCalls = (program: Program): ReadonlyMap<string, CallExpression> => {
  const names = cvaImportNames(program);
  const calls = new Map<string, CallExpression>();
  for (const statement of program.body) {
    const declaration =
      statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (declaration?.type === "VariableDeclaration" && declaration.kind === "const") {
      for (const { id, init } of declaration.declarations) {
        if (id.type === "Identifier" && isCallOf(init, names)) {
          calls.set(id.name, init);
        }
      }
    }
  }
  return calls;
};

/** The value without the TypeScript around it, as in `"p-4" as const`. */
const withoutTypes = (value: Value | undefined): Value | undefined =>
  value?.type === "TSAsExpression" ||
  value?.type === "TSSatisfiesExpression" ||
  value?.type === "TSNonNullExpression"
    ? withoutTypes(value.expression)
    : value;

/** The properties of an object literal whose names are written out, by name. */
const propertiesOf = (value: Value | undefined): ReadonlyMap<string, Expression> => {
  const object = withoutTypes(value);
  const properties = new Map<string, Expression>();
  if (object?.type === "ObjectExpression") {
    for (const property of object.properties) {
      if (property.type === "Property" && !property.computed) {
        const { key } = property;
        if (key.type === "Identifier") {
          properties.set(key.name, property.value);
        } else if (key.type === "Literal") {
          properties.set(String(key.value), property.value);
        }
      }
    }
  }
  return properties;
};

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
      const selectors = [...properties]
        .filter(([name]) => name !== "class" && name !== "className")
        .map(([name, value]) => `${name}: ${textOf(context, value)}`);
      return readValue(
        properties.get("class") ?? properties.get("className"),
        [...conditions, ...selectors],
        context,
      );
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
  return [
    ...readCva(cva, conditions, context),
    ...readValue(props.get("class") ?? props.get("className"), conditions, context),
  ];
};

const readLogical = (
  { operator, left, right }: LogicalExpression,
  conditions: readonly string[],
  context: Context,
): readonly ClassList[] => {
  const condition = textOf(context, left);
  if (operator === "&&") {
    return readValue(right, [...conditions, condition], context);
  }
  const fallback = operator === "??" ? `(${condition}) == null` : `!(${condition})`;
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

export const findClassNameAttribute = (element: JSXOpeningElement): JSXAttribute | undefined =>
  element.attributes
    .filter((attribute) => attribute.type === "JSXAttribute")
    .findLast(({ name }) => name.type === "JSXIdentifier" && name.name === "className");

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
