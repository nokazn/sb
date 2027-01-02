import type {
  Argument,
  ArrayExpressionElement,
  CallExpression,
  ConditionalExpression,
  Expression,
  JSXAttribute,
  JSXOpeningElement,
  ObjectExpression,
  Program,
  TemplateLiteral,
} from "oxc-parser";

/** A string in the code that holds classes. */
export type ClassList = {
  /** Where the text between the quotes starts and ends in the source. */
  readonly start: number;
  readonly end: number;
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

/** The properties of an object literal whose names are written out, by name. */
const propertiesOf = (object: Value | undefined): ReadonlyMap<string, Expression> => {
  const properties = new Map<string, Expression>();
  if (object?.type === "ObjectExpression") {
    for (const property of object.properties) {
      if (property.type === "Property" && !property.computed) {
        const { key, value } = property;
        if (key.type === "Identifier") {
          properties.set(key.name, value);
        } else if (key.type === "Literal") {
          properties.set(String(key.value), value);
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
  object.properties.flatMap((property) =>
    property.type === "Property" && !property.computed
      ? readValue(
          property.key.type === "Literal" ? property.key : undefined,
          [...conditions, textOf(context, property.value)],
          context,
        )
      : [],
  );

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
  const compound = settings.get("compoundVariants");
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
  return cva ? readCva(cva, conditions, context) : [];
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

const readString = (
  value: Extract<Expression, { type: "Literal" }> | TemplateLiteral,
  conditions: readonly string[],
): readonly ClassList[] => {
  const isPlain =
    value.type === "TemplateLiteral"
      ? value.expressions.length === 0
      : typeof value.value === "string";
  return isPlain ? [{ start: value.start + 1, end: value.end - 1, conditions }] : [];
};

/** The class lists written out in a value. Parts computed in another way are left out. */
const readValue = (
  value: Value | undefined,
  conditions: readonly string[],
  context: Context,
): readonly ClassList[] => {
  switch (value?.type) {
    case "Literal":
    case "TemplateLiteral":
      return readString(value, conditions);
    case "LogicalExpression":
      return value.operator === "&&"
        ? readValue(value.right, [...conditions, textOf(context, value.left)], context)
        : [];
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
