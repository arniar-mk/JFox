/** Vite, and so vitest, imports a file as its text when the specifier ends in `?raw`. */
declare module '*?raw' {
  const text: string;
  export default text;
}
