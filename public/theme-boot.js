// Aplica o tema guardado antes do primeiro paint (evita o clarão claro ao abrir em modo escuro).
// Ficheiro externo (não inline) para a Content-Security-Policy da app desktop não precisar de 'unsafe-inline'.
try {
  var t = JSON.parse(localStorage.getItem("cad-prototipo:settings") || "{}").theme;
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
} catch (e) { /* sem armazenamento: segue o sistema */ }
