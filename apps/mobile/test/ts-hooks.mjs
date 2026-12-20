// Lets `node --test` import the app's extensionless TypeScript modules
// (Node strips the types; this hook only adds the ".ts" Metro would resolve).
export async function resolve(spec, ctx, next) {
  try {
    return await next(spec, ctx);
  } catch (err) {
    if (spec.startsWith('.') && !/\.[cm]?[jt]s$/.test(spec)) return next(`${spec}.ts`, ctx);
    throw err;
  }
}
