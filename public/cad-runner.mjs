import { execFile, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { constants, cpus, setPriority, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
// src/doc/plural.ts
/** `n` seguido da forma certa: singular só para 1 (0 e 2+ levam plural, como em português). */
function pl(n, singular, plural) {
	return `${n} ${n === 1 ? singular : plural}`;
}
// src/doc/expr.ts
var ExprError = class extends Error {
	pos;
	constructor(message, pos) {
		super(message);
		this.pos = pos;
	}
};
const UNITS = {
	mm: 1,
	cm: 10,
	m: 1e3,
	in: 25.4,
	ft: 304.8,
	deg: 1,
	rad: 180 / Math.PI
};
const LEN = [1, 0];
const ANG = [0, 1];
const UNIT_DIM = {
	mm: LEN,
	cm: LEN,
	m: LEN,
	in: LEN,
	ft: LEN,
	deg: ANG,
	rad: ANG
};
const D2R = Math.PI / 180;
const FUNCS = {
	sin: {
		n: [1, 1],
		f: (a) => Math.sin(a * D2R)
	},
	cos: {
		n: [1, 1],
		f: (a) => Math.cos(a * D2R)
	},
	tan: {
		n: [1, 1],
		f: (a) => Math.tan(a * D2R)
	},
	asin: {
		n: [1, 1],
		f: (a) => Math.asin(a) / D2R
	},
	acos: {
		n: [1, 1],
		f: (a) => Math.acos(a) / D2R
	},
	atan: {
		n: [1, 1],
		f: (a) => Math.atan(a) / D2R
	},
	atan2: {
		n: [2, 2],
		f: (y, x) => Math.atan2(y, x) / D2R
	},
	sqrt: {
		n: [1, 1],
		f: Math.sqrt
	},
	abs: {
		n: [1, 1],
		f: Math.abs
	},
	exp: {
		n: [1, 1],
		f: Math.exp
	},
	ln: {
		n: [1, 1],
		f: Math.log
	},
	log: {
		n: [1, 1],
		f: Math.log10
	},
	pow: {
		n: [2, 2],
		f: Math.pow
	},
	round: {
		n: [1, 1],
		f: Math.round
	},
	floor: {
		n: [1, 1],
		f: Math.floor
	},
	ceil: {
		n: [1, 1],
		f: Math.ceil
	},
	min: {
		n: [1, 64],
		f: Math.min
	},
	max: {
		n: [1, 64],
		f: Math.max
	},
	if: {
		n: [3, 3],
		f: (c, a, b) => c ? a : b
	},
	clamp: {
		n: [3, 3],
		f: (x, a, b) => Math.min(Math.max(x, a), b)
	},
	sign: {
		n: [1, 1],
		f: Math.sign
	}
};
/** Palavras reservadas dos operadores lógicos. */
const WORD_OPS = {
	and: "&&",
	or: "||",
	not: "!"
};
const CONSTS = {
	pi: Math.PI,
	e: Math.E
};
function tokenize(src) {
	const toks = [];
	let i = 0;
	let depth = 0;
	while (i < src.length) {
		const ch = src[i];
		if (/\s/.test(ch)) {
			i++;
			continue;
		}
		if (/[0-9.]/.test(ch)) {
			const m = depth === 0 ? /^\d+,\d+([eE][+-]?\d+)?(?![\d.])/.exec(src.slice(i)) ?? /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i)) : /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
			if (!m) throw new ExprError(`Número inválido`, i);
			toks.push({
				t: "num",
				v: m[0].replace(",", "."),
				pos: i
			});
			i += m[0].length;
			continue;
		}
		if (ch === "°" || ch === "º") {
			toks.push({
				t: "id",
				v: "deg",
				pos: i
			});
			i++;
			continue;
		}
		if (/[\p{L}_]/u.test(ch)) {
			const m = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(src.slice(i));
			toks.push(m[0] in WORD_OPS ? {
				t: "op",
				v: WORD_OPS[m[0]],
				pos: i
			} : {
				t: "id",
				v: m[0],
				pos: i
			});
			i += m[0].length;
			continue;
		}
		const two = src.slice(i, i + 2);
		if ([
			"<=",
			">=",
			"==",
			"!=",
			"&&",
			"||"
		].includes(two)) {
			toks.push({
				t: "op",
				v: two,
				pos: i
			});
			i += 2;
			continue;
		}
		if ("+-*/%^(),<>!".includes(ch)) {
			if (ch === "(") depth++;
			else if (ch === ")") depth = Math.max(0, depth - 1);
			toks.push({
				t: "op",
				v: ch,
				pos: i
			});
			i++;
			continue;
		}
		throw new ExprError(`Carácter inesperado "${ch}"`, i);
	}
	toks.push({
		t: "end",
		v: "",
		pos: src.length
	});
	return toks;
}
/** Converte texto numa árvore. Lança ExprError com a posição do erro. */
function parse(src) {
	const toks = tokenize(src);
	let i = 0;
	const peek = () => toks[i];
	const eat = (v) => {
		const t = toks[i];
		if (v !== void 0 && t.v !== v) throw new ExprError(t.t === "end" ? `Falta "${v}"` : `Esperava "${v}"`, t.pos);
		i++;
		return t;
	};
	const isOp = (...v) => peek().t === "op" && v.includes(peek().v);
	const expr = () => {
		let a = and();
		while (isOp("||")) {
			eat();
			a = {
				k: "bin",
				op: "||",
				a,
				b: and()
			};
		}
		return a;
	};
	const and = () => {
		let a = cmp();
		while (isOp("&&")) {
			eat();
			a = {
				k: "bin",
				op: "&&",
				a,
				b: cmp()
			};
		}
		return a;
	};
	const cmp = () => {
		const a = sum();
		if (isOp("<", "<=", ">", ">=", "==", "!=")) return {
			k: "bin",
			op: eat().v,
			a,
			b: sum()
		};
		return a;
	};
	const sum = () => {
		let a = term();
		while (peek().t === "op" && (peek().v === "+" || peek().v === "-")) a = {
			k: "bin",
			op: eat().v,
			a,
			b: term()
		};
		return a;
	};
	const term = () => {
		let a = unary();
		while (peek().t === "op" && "*/%".includes(peek().v)) a = {
			k: "bin",
			op: eat().v,
			a,
			b: unary()
		};
		return a;
	};
	const unary = () => {
		if (peek().t === "op" && peek().v === "!") {
			eat();
			return {
				k: "not",
				a: unary()
			};
		}
		if (peek().t === "op" && peek().v === "-") {
			eat();
			return {
				k: "neg",
				a: unary()
			};
		}
		if (peek().t === "op" && peek().v === "+") {
			eat();
			return unary();
		}
		return power();
	};
	const power = () => {
		const a = atom();
		if (peek().t === "op" && peek().v === "^") {
			eat();
			return {
				k: "bin",
				op: "^",
				a,
				b: unary()
			};
		}
		return a;
	};
	const atom = () => {
		const t = peek();
		if (t.t === "num") {
			eat();
			let v = parseFloat(t.v);
			const u = peek();
			if (u.t === "id" && u.v in UNITS && !(toks[i + 1]?.v === "(")) {
				eat();
				return {
					k: "num",
					v: v * UNITS[u.v],
					d: UNIT_DIM[u.v]
				};
			}
			return {
				k: "num",
				v
			};
		}
		if (t.t === "id") {
			eat();
			if (peek().v === "(") {
				eat("(");
				const args = [];
				if (peek().v !== ")") {
					args.push(expr());
					while (peek().v === ",") {
						eat(",");
						args.push(expr());
					}
				}
				eat(")");
				const fn = FUNCS[t.v];
				if (!fn) throw new ExprError(`Função desconhecida "${t.v}"`, t.pos);
				if (args.length < fn.n[0] || args.length > fn.n[1]) throw new ExprError(`"${t.v}" espera ${fn.n[0] === fn.n[1] ? pl(fn.n[0], "argumento", "argumentos") : `${fn.n[0]}–${fn.n[1]} argumentos`}`, t.pos);
				return {
					k: "call",
					fn: t.v,
					args,
					pos: t.pos
				};
			}
			return {
				k: "var",
				name: t.v,
				pos: t.pos
			};
		}
		if (t.v === "(") {
			eat("(");
			const e = expr();
			eat(")");
			return e;
		}
		throw new ExprError(t.t === "end" ? "Expressão incompleta" : `Inesperado "${t.v}"`, t.pos);
	};
	const root = expr();
	if (peek().t !== "end") throw new ExprError(`Inesperado "${peek().v}"`, peek().pos);
	return root;
}
const EQ_TOL = 1e-9;
function evaluate(node, scope) {
	switch (node.k) {
		case "num": return node.v;
		case "neg": return -evaluate(node.a, scope);
		case "not": return evaluate(node.a, scope) ? 0 : 1;
		case "var": {
			if (node.name in CONSTS) return CONSTS[node.name];
			const v = scope(node.name);
			if (v === void 0) throw new ExprError(`Variável desconhecida "${node.name}"`, node.pos);
			return v;
		}
		case "call": return FUNCS[node.fn].f(...node.args.map((a) => evaluate(a, scope)));
		case "bin": {
			const a = evaluate(node.a, scope), b = evaluate(node.b, scope);
			switch (node.op) {
				case "+": return a + b;
				case "-": return a - b;
				case "*": return a * b;
				case "/": return a / b;
				case "%": return a % b;
				case "^": return Math.pow(a, b);
				case "<": return a < b ? 1 : 0;
				case "<=": return a <= b + EQ_TOL * Math.max(1, Math.abs(b)) ? 1 : 0;
				case ">": return a > b ? 1 : 0;
				case ">=": return a >= b - EQ_TOL * Math.max(1, Math.abs(b)) ? 1 : 0;
				case "==": return Math.abs(a - b) <= EQ_TOL * Math.max(1, Math.abs(a), Math.abs(b)) ? 1 : 0;
				case "!=": return Math.abs(a - b) > EQ_TOL * Math.max(1, Math.abs(a), Math.abs(b)) ? 1 : 0;
				case "&&": return a && b ? 1 : 0;
				case "||": return a || b ? 1 : 0;
			}
		}
	}
	throw new Error("nó inválido");
}
// src/sim/case.ts
/** A carga está ativa no passo k (sem `steps`: em todos). */
const activeIn = (l, k) => !l.steps || l.steps.includes(k);
/** Valores aceites nos enumerados de um caso CFD (escritos tal e qual nos dicionários/configurações). */
const CFD_SOLVERS = ["openfoam", "su2"];
const CFD_REGIMES = ["internal", "external"];
const CFD_TURBULENCE = [
	"laminar",
	"kOmegaSST",
	"kEpsilon"
];
/** Nome de patch/grupo: vira nome de ficheiro (`constant/triSurface/<nome>.stl`) e entrada de dicionário. */
const PATCH_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/**
* Valida um caso CFD antes de o escrever para os ficheiros do solver: os enumerados são copiados
* literalmente para os dicionários do OpenFOAM e a configuração do SU2, por isso um valor fora da lista
* (p. ex. `RASModel x; #include ...`) é recusado com uma mensagem clara em vez de chegar ao solver.
*/
function assertCfdCase(c) {
	const oneOf = (what, v, ok) => {
		if (typeof v !== "string" || !ok.includes(v)) throw new Error(`Caso CFD: ${what} desconhecido ${JSON.stringify(v)} (aceites: ${ok.join(", ")})`);
	};
	if (!c || typeof c !== "object") throw new Error("Caso CFD inválido");
	oneOf("solver", c.solver, CFD_SOLVERS);
	oneOf("regime", c.regime, CFD_REGIMES);
	oneOf("modelo de turbulência", c.turbulence, CFD_TURBULENCE);
	if (!c.groups || typeof c.groups !== "object") throw new Error("Caso CFD: grupos em falta");
	for (const name of Object.keys(c.groups)) if (!PATCH_NAME.test(name)) throw new Error(`Caso CFD: nome de grupo inválido ${JSON.stringify(name)}`);
	const pos = (what, v) => {
		if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new Error(`Caso CFD: ${what} inválido ${JSON.stringify(v)}`);
	};
	pos("rho do fluido", c.fluid?.rho);
	pos("nu do fluido", c.fluid?.nu);
	pos("número de iterações", c.iterations);
	if (!Number.isInteger(c.iterations)) throw new Error(`Caso CFD: número de iterações inválido ${JSON.stringify(c.iterations)}`);
}
const sub$2 = (p, q) => [
	p[0] - q[0],
	p[1] - q[1],
	p[2] - q[2]
];
const cross$2 = (p, q) => [
	p[1] * q[2] - p[2] * q[1],
	p[2] * q[0] - p[0] * q[2],
	p[0] * q[1] - p[1] * q[0]
];
const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const unit = (p) => {
	const n = Math.hypot(...p);
	return n > 1e-12 ? [
		p[0] / n,
		p[1] / n,
		p[2] / n
	] : null;
};
/**
* Eixos locais (ex, ey, ez em coordenadas globais) de um referencial no ponto `p` (mm): retangular
* (iguais em todo o lado) ou cilíndrico (radial, tangencial, axial de a para b). Erro se o
* referencial for degenerado; no cilíndrico, null para um ponto sobre o eixo.
*/
/** Função T(p) (°C) de um campo de temperatura; erro se der um valor não finito. */
function thermalFieldAt(l) {
	const node = parse(l.t);
	return (p) => {
		const T = evaluate(node, (n) => n === "x" ? p[0] : n === "y" ? p[1] : n === "z" ? p[2] : l.vars[n]);
		if (!Number.isFinite(T)) throw new Error(`Campo de temperatura: valor não finito em (${p.join(", ")})`);
		return T;
	};
}
function csysAxes(c, p = [
	0,
	0,
	0
]) {
	if (c.type === "rect") {
		const ex = unit(c.a), ez = unit(cross$2(c.a, c.b));
		if (!ex || !ez) throw new Error("Referencial local: os pontos a e b têm de definir um plano (não nulos nem alinhados com a origem)");
		return [
			ex,
			cross$2(ez, ex),
			ez
		];
	}
	const ez = unit(sub$2(c.b, c.a));
	if (!ez) throw new Error("Referencial local cilíndrico: os pontos a e b do eixo têm de ser diferentes");
	const d = sub$2(p, c.a), along = dot(d, ez);
	const er = unit([
		d[0] - along * ez[0],
		d[1] - along * ez[1],
		d[2] - along * ez[2]
	]);
	return er ? [
		er,
		cross$2(ez, er),
		ez
	] : null;
}
const csysToLocal = (ax, v) => ax.map((e) => dot(e, v));
/** Fator da amplitude no instante t (interpolação linear; constante fora da tabela). Sem dinâmica: 1. */
/** Tempo em segundos para o texto (com horas a partir de 1 h): «7200 s (2 h)». */
const fmtTime = (t) => `${+t.toPrecision(4)} s${t >= 3600 ? ` (${+(t / 3600).toPrecision(3)} h)` : ""}`;
function amplitudeAt(c, t) {
	const a = c.dynamic?.amplitude;
	if (!a?.length) return 1;
	if (t <= a[0][0]) return a[0][1];
	for (let i = 1; i < a.length; i++) if (t <= a[i][0]) return a[i - 1][1] + (a[i][1] - a[i - 1][1]) * (t - a[i - 1][0]) / (a[i][0] - a[i - 1][0] || 1);
	return a[a.length - 1][1];
}
/**
* Integral no tempo da amplitude (∫₀ᵗ a dτ, em s), em tabela: a velocidade imposta v·a(t) passa a
* deslocamento imposto v·∫a nos solvers que só impõem deslocamentos. Exato nos vértices; `sub` pontos
* por troço (o integral de um troço linear é uma parábola); prolongada até `until` e um pouco além.
*/
function amplitudeIntegral(a, until, sub = 8) {
	const pts = a.length ? a.map(([t, v]) => [t, v]) : [[0, 1]];
	if (pts[0][0] > 0) pts.unshift([0, pts[0][1]]);
	const end = Math.max(until, pts[pts.length - 1][0]);
	if (pts[pts.length - 1][0] < end) pts.push([end, pts[pts.length - 1][1]]);
	const tail = pts[pts.length - 1][1];
	pts.push([end * 1.5 || 1, tail]);
	const out = [[pts[0][0], 0]];
	let acc = 0;
	for (let i = 1; i < pts.length; i++) {
		const [t0, f0] = pts[i - 1], [t1, f1] = pts[i], h = t1 - t0;
		if (!(h > 0)) continue;
		const n = f0 === f1 ? 1 : sub;
		for (let j = 1; j <= n; j++) {
			const s = h * j / n;
			out.push([t0 + s, acc + f0 * s + (f1 - f0) * s * s / (2 * h)]);
		}
		acc += h * (f0 + f1) / 2;
	}
	return out;
}
/** Número de camadas das secções de casca (o máximo da base e das regiões; isotrópico conta 1). */
function shellLayerCount(c) {
	const s = c.shell;
	if (!s) return 0;
	return Math.max(s.plies?.length || 1, ...(s.regions ?? []).map((r) => r.plies.length));
}
// src/sim/elements.ts
const id = (n) => Array.from({ length: n }, (_, i) => i);
const HEX20_CCX = [
	0,
	1,
	2,
	3,
	4,
	5,
	6,
	7,
	8,
	11,
	13,
	9,
	16,
	18,
	19,
	17,
	10,
	12,
	14,
	15
];
const HEX20_ASTER = [
	0,
	1,
	2,
	3,
	4,
	5,
	6,
	7,
	8,
	11,
	13,
	9,
	10,
	12,
	14,
	15,
	16,
	18,
	19,
	17
];
const HEX_FACES$1 = [
	[
		0,
		1,
		2,
		3
	],
	[
		4,
		7,
		6,
		5
	],
	[
		0,
		4,
		5,
		1
	],
	[
		1,
		5,
		6,
		2
	],
	[
		2,
		6,
		7,
		3
	],
	[
		3,
		7,
		4,
		0
	]
];
/** Faces do tetraedro (CalculiX): F1 = 1-2-3, F2 = 1-4-2, F3 = 2-4-3, F4 = 3-4-1. */
const TET_FACES = [
	[
		0,
		1,
		2
	],
	[
		0,
		3,
		1
	],
	[
		1,
		3,
		2
	],
	[
		2,
		3,
		0
	]
];
const SOLIDS = {
	4: {
		kind: "tet",
		order: 1,
		gmsh: 4,
		nodes: 4,
		corners: 4,
		toCcx: id(4),
		toAster: id(4),
		aster: "TETRA4",
		faces: TET_FACES
	},
	11: {
		kind: "tet",
		order: 2,
		gmsh: 11,
		nodes: 10,
		corners: 4,
		toCcx: [
			0,
			1,
			2,
			3,
			4,
			5,
			6,
			7,
			9,
			8
		],
		toAster: [
			0,
			1,
			2,
			3,
			4,
			5,
			6,
			7,
			9,
			8
		],
		aster: "TETRA10",
		faces: TET_FACES
	},
	5: {
		kind: "hex",
		order: 1,
		gmsh: 5,
		nodes: 8,
		corners: 8,
		toCcx: id(8),
		toAster: id(8),
		aster: "HEXA8",
		faces: HEX_FACES$1
	},
	17: {
		kind: "hex",
		order: 2,
		gmsh: 17,
		nodes: 20,
		corners: 8,
		toCcx: HEX20_CCX,
		toAster: HEX20_ASTER,
		aster: "HEXA20",
		faces: HEX_FACES$1
	}
};
const FACES = {
	2: {
		kind: "tri",
		gmsh: 2,
		nodes: 3,
		corners: 3,
		weights: [
			1 / 3,
			1 / 3,
			1 / 3
		],
		aster: "TRIA3",
		toAster: id(3)
	},
	9: {
		kind: "tri",
		gmsh: 9,
		nodes: 6,
		corners: 3,
		weights: [
			0,
			0,
			0,
			1 / 3,
			1 / 3,
			1 / 3
		],
		aster: "TRIA6",
		toAster: id(6)
	},
	3: {
		kind: "quad",
		gmsh: 3,
		nodes: 4,
		corners: 4,
		weights: [
			1 / 4,
			1 / 4,
			1 / 4,
			1 / 4
		],
		aster: "QUAD4",
		toAster: id(4)
	},
	16: {
		kind: "quad",
		gmsh: 16,
		nodes: 8,
		corners: 4,
		weights: [
			-1 / 12,
			-1 / 12,
			-1 / 12,
			-1 / 12,
			1 / 3,
			1 / 3,
			1 / 3,
			1 / 3
		],
		aster: "QUAD8",
		toAster: id(8)
	}
};
const isSolidType = (t) => t in SOLIDS;
const isFaceType = (t) => t in FACES;
const sub$1 = (a, b) => [
	a[0] - b[0],
	a[1] - b[1],
	a[2] - b[2]
];
const cross$1 = (u, v) => [
	u[1] * v[2] - u[2] * v[1],
	u[2] * v[0] - u[0] * v[2],
	u[0] * v[1] - u[1] * v[0]
];
/** Chave de uma face pelos nós de canto (independente da ordem). */
const faceKey = (nodes) => [...nodes].sort((x, y) => x - y).join(",");
/** Funções de forma das faces (numeração Gmsh) em coordenadas naturais (ξ, η). */
function shape(type, x, y) {
	switch (type) {
		case 2: return [
			1 - x - y,
			x,
			y
		];
		case 9: {
			const L = [
				1 - x - y,
				x,
				y
			];
			return [
				L[0] * (2 * L[0] - 1),
				L[1] * (2 * L[1] - 1),
				L[2] * (2 * L[2] - 1),
				4 * L[0] * L[1],
				4 * L[1] * L[2],
				4 * L[2] * L[0]
			];
		}
		case 3: return [
			[-1, -1],
			[1, -1],
			[1, 1],
			[-1, 1]
		].map(([a, b]) => (1 + a * x) * (1 + b * y) / 4);
		case 16: return [
			...[
				[-1, -1],
				[1, -1],
				[1, 1],
				[-1, 1]
			].map(([a, b]) => (1 + a * x) * (1 + b * y) * (a * x + b * y - 1) / 4),
			(1 - x * x) * (1 - y) / 2,
			(1 + x) * (1 - y * y) / 2,
			(1 - x * x) * (1 + y) / 2,
			(1 - x) * (1 - y * y) / 2
		];
	}
	throw new Error(`Face do tipo Gmsh ${type} sem funções de forma`);
}
/** Derivadas das funções de forma em ξ e η (analíticas). */
function dshape(type, x, y) {
	switch (type) {
		case 2: return [[
			-1,
			1,
			0
		], [
			-1,
			0,
			1
		]];
		case 9: {
			const L = [
				1 - x - y,
				x,
				y
			], dx = [
				-1,
				1,
				0
			], dy = [
				-1,
				0,
				1
			];
			const d = (D) => [
				0,
				1,
				2
			].map((i) => (4 * L[i] - 1) * D[i]).concat([
				[0, 1],
				[1, 2],
				[2, 0]
			].map(([i, j]) => 4 * (D[i] * L[j] + L[i] * D[j])));
			return [d(dx), d(dy)];
		}
		case 3: {
			const c = [
				[-1, -1],
				[1, -1],
				[1, 1],
				[-1, 1]
			];
			return [c.map(([a, b]) => a * (1 + b * y) / 4), c.map(([a, b]) => b * (1 + a * x) / 4)];
		}
		case 16: {
			const c = [
				[-1, -1],
				[1, -1],
				[1, 1],
				[-1, 1]
			];
			return [[
				...c.map(([a, b]) => a * (1 + b * y) * (2 * a * x + b * y) / 4),
				-x * (1 - y),
				(1 - y * y) / 2,
				-x * (1 + y),
				-(1 - y * y) / 2
			], [
				...c.map(([a, b]) => b * (1 + a * x) * (a * x + 2 * b * y) / 4),
				-(1 - x * x) / 2,
				-(1 + x) * y,
				(1 - x * x) / 2,
				-(1 - x) * y
			]];
		}
	}
	throw new Error(`Face do tipo Gmsh ${type} sem funções de forma`);
}
const G3$1 = [
	[-Math.sqrt(.6), 5 / 9],
	[0, 8 / 9],
	[Math.sqrt(.6), 5 / 9]
];
const TA$1 = .445948490915965;
const TB$1 = .091576213509771;
const WA = .223381589678011 / 2;
const WB = .109951743655322 / 2;
/** Regras de Gauss: quadrilátero 3×3 e triângulo de 6 pontos (grau 4), [ξ, η, peso]. */
const GAUSS = {
	quad: G3$1.flatMap(([a, wa]) => G3$1.map(([b, wb]) => [
		a,
		b,
		wa * wb
	])),
	tri: [
		[
			TA$1,
			TA$1,
			WA
		],
		[
			1 - 2 * TA$1,
			TA$1,
			WA
		],
		[
			TA$1,
			1 - 2 * TA$1,
			WA
		],
		[
			TB$1,
			TB$1,
			WB
		],
		[
			1 - 2 * TB$1,
			TB$1,
			WB
		],
		[
			TB$1,
			1 - 2 * TB$1,
			WB
		]
	]
};
/**
* Integrais de uma face (nós pela ordem Gmsh): área, área nodal consistente ∫Nᵢ dA (a fração de uma
* tração uniforme que vai para cada nó) e vetor área nodal ∫Nᵢ n dA (pressão), com a normal pela
* regra da mão direita na ordem dos nós. Exato nas faces planas; isoparamétrico nas curvas.
*/
function faceIntegrals(type, pts) {
	const ft = FACES[type];
	if (type === 2) {
		const n = cross$1(sub$1(pts[1], pts[0]), sub$1(pts[2], pts[0])), area = Math.hypot(n[0], n[1], n[2]) / 2;
		const v = [
			n[0] / 6,
			n[1] / 6,
			n[2] / 6
		];
		return {
			area,
			nodal: [
				area / 3,
				area / 3,
				area / 3
			],
			vec: [
				v,
				[...v],
				[...v]
			]
		};
	}
	const nodal = new Array(ft.nodes).fill(0), vec = Array.from({ length: ft.nodes }, () => [
		0,
		0,
		0
	]);
	let area = 0;
	for (const [x, y, w] of GAUSS[ft.kind]) {
		const [Dx, Dy] = dshape(type, x, y);
		const dx = [
			0,
			0,
			0
		], dy = [
			0,
			0,
			0
		];
		pts.forEach((p, i) => {
			for (let k = 0; k < 3; k++) {
				dx[k] += Dx[i] * p[k];
				dy[k] += Dy[i] * p[k];
			}
		});
		const n = cross$1(dx, dy);
		const J = Math.hypot(n[0], n[1], n[2]);
		area += w * J;
		shape(type, x, y).forEach((Ni, i) => {
			nodal[i] += w * Ni * J;
			for (let k = 0; k < 3; k++) vec[i][k] += w * Ni * n[k];
		});
	}
	return {
		area,
		nodal,
		vec
	};
}
/** Linhas da malha nas arestas: line2 (Gmsh 1) e line3 (Gmsh 8, nós [ponta 0, ponta 1, meio]). */
const LINES = {
	1: {
		nodes: 2,
		aster: "SEG2"
	},
	8: {
		nodes: 3,
		aster: "SEG3"
	}
};
const isLineType = (t) => t in LINES;
/**
* Integrais de uma linha (nós pela ordem Gmsh): comprimento e comprimento nodal consistente ∫Nᵢ ds
* (a fração de uma força uniforme por comprimento que vai para cada nó). Linear: L/2 em cada ponta;
* quadrática reta: L/6 nas pontas e 2L/3 no meio (isoparamétrica nas curvas, Gauss de 3 pontos).
*/
function lineIntegrals(type, pts) {
	if (type === 1) {
		const L = Math.hypot(...sub$1(pts[1], pts[0]));
		return {
			length: L,
			nodal: [L / 2, L / 2]
		};
	}
	if (type !== 8) throw new Error(`Linha do tipo Gmsh ${type} sem funções de forma`);
	const nodal = [
		0,
		0,
		0
	];
	let length = 0;
	for (const [x, w] of G3$1) {
		const N = [
			x * (x - 1) / 2,
			x * (x + 1) / 2,
			1 - x * x
		], D = [
			x - .5,
			x + .5,
			-2 * x
		];
		const t = [
			0,
			0,
			0
		];
		pts.forEach((p, i) => {
			for (let k = 0; k < 3; k++) t[k] += D[i] * p[k];
		});
		const J = Math.hypot(t[0], t[1], t[2]);
		length += w * J;
		N.forEach((Ni, i) => nodal[i] += w * Ni * J);
	}
	return {
		length,
		nodal
	};
}
// src/sim/msh.ts
const NODES_PER = {
	1: 2,
	2: 3,
	3: 4,
	4: 4,
	5: 8,
	6: 6,
	7: 5,
	8: 3,
	9: 6,
	11: 10,
	15: 1,
	16: 8,
	17: 20,
	18: 15,
	19: 13
};
/**
* Lê uma malha MSH 4.1. Texto: ASCII. Bytes: ASCII ou binário (a malha ao vivo pede binário ao
* Gmsh — escreve-se e lê-se em metade do tempo).
*/
function parseMsh(src) {
	if (typeof src !== "string") {
		const head = new TextDecoder().decode(src.subarray(0, 64));
		const fmt = /\$MeshFormat\r?\n(\S+)\s+(\S+)/.exec(head);
		if (fmt && fmt[1].startsWith("4") && fmt[2] === "1") return parseMshBinary(src);
		src = new TextDecoder().decode(src);
	}
	const lines = src.split(/\r?\n/);
	let i = 0;
	const next = () => lines[i++]?.trim() ?? "";
	const nodes = /* @__PURE__ */ new Map();
	const blocks = [];
	const physicals = /* @__PURE__ */ new Map();
	const entityPhysicals = /* @__PURE__ */ new Map();
	const entityBox = /* @__PURE__ */ new Map();
	while (i < lines.length) {
		const l = next();
		if (l === "$MeshFormat") {
			const [ver, binary] = next().split(/\s+/);
			if (!ver.startsWith("4")) throw new Error(`Formato MSH ${ver} não suportado (usar 4.1 ASCII)`);
			if (binary !== "0") throw new Error("Malha MSH binária: exporte em ASCII");
		} else if (l === "$PhysicalNames") {
			const n = Number(next());
			for (let k = 0; k < n; k++) {
				const m = /^(\d+)\s+(\d+)\s+"(.*)"$/.exec(next());
				if (m) physicals.set(m[3], {
					dim: Number(m[1]),
					tag: Number(m[2])
				});
			}
		} else if (l === "$Entities") {
			const [np, nc, ns, nv] = next().split(/\s+/).map(Number);
			const read = (dim, count) => {
				for (let k = 0; k < count; k++) {
					const v = next().split(/\s+/).map(Number);
					const off = dim === 0 ? 4 : 7;
					const nPhys = v[off];
					entityPhysicals.set(`${dim}:${v[0]}`, v.slice(off + 1, off + 1 + nPhys));
					if (dim) entityBox.set(`${dim}:${v[0]}`, v.slice(1, 7));
				}
			};
			read(0, np);
			read(1, nc);
			read(2, ns);
			read(3, nv);
		} else if (l === "$Nodes") {
			const [nb] = next().split(/\s+/).map(Number);
			for (let b = 0; b < nb; b++) {
				const [, , param, count] = next().split(/\s+/).map(Number);
				if (param) throw new Error("Nós paramétricos não suportados");
				const tags = [];
				for (let k = 0; k < count; k++) tags.push(Number(next()));
				for (let k = 0; k < count; k++) {
					const [x, y, z] = next().split(/\s+/).map(Number);
					nodes.set(tags[k], [
						x,
						y,
						z
					]);
				}
			}
		} else if (l === "$Elements") {
			const [nb] = next().split(/\s+/).map(Number);
			for (let b = 0; b < nb; b++) {
				const [dim, entity, type, count] = next().split(/\s+/).map(Number);
				const per = NODES_PER[type];
				if (!per) throw new Error(`Tipo de elemento Gmsh ${type} não suportado`);
				const conn = [], tags = [];
				for (let k = 0; k < count; k++) {
					const v = next().split(/\s+/).map(Number);
					tags.push(v[0]);
					for (let j = 1; j <= per; j++) conn.push(v[j]);
				}
				blocks.push({
					dim,
					entity,
					type,
					conn,
					tags
				});
			}
		}
	}
	if (!nodes.size) throw new Error("A malha não tem nós");
	return {
		nodes,
		blocks,
		physicals,
		entityPhysicals,
		entityBox
	};
}
/** MSH 4.1 binário (Gmsh, little-endian, size_t de 8 bytes); `$PhysicalNames` vem em texto. */
function parseMshBinary(buf) {
	const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	let p = 0;
	const line = () => {
		let e = p;
		while (e < buf.length && buf[e] !== 10) e++;
		const s = new TextDecoder().decode(buf.subarray(p, e)).trim();
		p = e + 1;
		return s;
	};
	const i32 = () => {
		const v = dv.getInt32(p, true);
		p += 4;
		return v;
	};
	const sz = () => {
		const v = dv.getUint32(p, true) + dv.getUint32(p + 4, true) * 4294967296;
		p += 8;
		return v;
	};
	const f64 = () => {
		const v = dv.getFloat64(p, true);
		p += 8;
		return v;
	};
	const nodes = /* @__PURE__ */ new Map();
	const blocks = [];
	const physicals = /* @__PURE__ */ new Map();
	const entityPhysicals = /* @__PURE__ */ new Map();
	const entityBox = /* @__PURE__ */ new Map();
	while (p < buf.length) {
		const l = line();
		if (l === "$MeshFormat") {
			const [, , size] = line().split(/\s+/);
			if (size !== "8") throw new Error(`Malha MSH binária com size_t de ${size} bytes não suportada`);
			if (i32() !== 1) throw new Error("Malha MSH binária big-endian não suportada");
		} else if (l === "$PhysicalNames") {
			const n = Number(line());
			for (let k = 0; k < n; k++) {
				const m = /^(\d+)\s+(\d+)\s+"(.*)"$/.exec(line());
				if (m) physicals.set(m[3], {
					dim: Number(m[1]),
					tag: Number(m[2])
				});
			}
		} else if (l === "$Entities") {
			const counts = [
				sz(),
				sz(),
				sz(),
				sz()
			];
			for (let dim = 0; dim < 4; dim++) for (let k = 0; k < counts[dim]; k++) {
				const tag = i32();
				const box = dim === 0 ? [
					f64(),
					f64(),
					f64()
				] : [
					f64(),
					f64(),
					f64(),
					f64(),
					f64(),
					f64()
				];
				const phys = [];
				for (let n = sz(); n > 0; n--) phys.push(i32());
				entityPhysicals.set(`${dim}:${tag}`, phys);
				if (dim) {
					entityBox.set(`${dim}:${tag}`, box);
					const nb = sz();
					p += nb * 4;
				}
			}
		} else if (l === "$Nodes") {
			const nb = sz();
			p += 24;
			for (let b = 0; b < nb; b++) {
				i32();
				i32();
				const param = i32(), count = sz();
				if (param) throw new Error("Nós paramétricos não suportados");
				const t0 = p;
				p += count * 8;
				for (let k = 0; k < count; k++) {
					const tag = dv.getUint32(t0 + k * 8, true) + dv.getUint32(t0 + k * 8 + 4, true) * 4294967296;
					nodes.set(tag, [
						f64(),
						f64(),
						f64()
					]);
				}
			}
		} else if (l === "$Elements") {
			const nb = sz();
			p += 24;
			for (let b = 0; b < nb; b++) {
				const dim = i32(), entity = i32(), type = i32(), count = sz();
				const per = NODES_PER[type];
				if (!per) throw new Error(`Tipo de elemento Gmsh ${type} não suportado`);
				const conn = new Array(count * per), tags = new Array(count);
				for (let k = 0, c = 0; k < count; k++) {
					tags[k] = sz();
					for (let j = 0; j < per; j++) conn[c++] = sz();
				}
				blocks.push({
					dim,
					entity,
					type,
					conn,
					tags
				});
			}
		} else if (l.startsWith("$") && !l.startsWith("$End")) {
			const end = new TextEncoder().encode(`$End${l.slice(1)}`);
			let q = p;
			outer: for (; q <= buf.length - end.length; q++) {
				for (let j = 0; j < end.length; j++) if (buf[q + j] !== end[j]) continue outer;
				break;
			}
			p = q;
		}
	}
	if (!nodes.size) throw new Error("A malha não tem nós");
	return {
		nodes,
		blocks,
		physicals,
		entityPhysicals,
		entityBox
	};
}
/** Blocos de elementos que pertencem a um grupo físico (por nome). */
function physicalBlocks(m, name) {
	const p = m.physicals.get(name);
	if (!p) return [];
	return m.blocks.filter((b) => b.dim === p.dim && (m.entityPhysicals.get(`${b.dim}:${b.entity}`) ?? []).includes(p.tag));
}
/**
* Blocos de elementos de volume do caso (tetraedros e hexaedros): o grupo SOLID ou, nas montagens,
* os grupos dos corpos (B1, B2, …). Prismas e pirâmides dão erro (o mesher não os deve produzir).
*/
function solidBlocks(m, bodies) {
	const all = (bodies?.length ? bodies.map((b) => b.group) : ["SOLID"]).flatMap((n) => physicalBlocks(m, n)).filter((b) => b.dim === 3);
	const other = all.find((b) => !isSolidType(b.type));
	if (other) throw new Error(`A malha tem ${[6, 18].includes(other.type) ? "prismas" : [7, 19].includes(other.type) ? "pirâmides" : `elementos do tipo Gmsh ${other.type}`}: use hexaedros estruturados, subdivisão ou tetraedros`);
	if (new Set(all.map((b) => SOLIDS[b.type].order)).size > 1) throw new Error("A malha mistura elementos lineares e quadráticos");
	return all;
}
/** Casca: blocos 2D do grupo SHELL (só triângulos, tri3/tri6 → S3/S6, sem misturar ordens). */
function shellBlocks(m) {
	const all = physicalBlocks(m, "SHELL").filter((b) => b.dim === 2);
	if (all.some((b) => b.type !== 2 && b.type !== 9)) throw new Error("A malha de casca tem quadriláteros: só são suportados triângulos (S3/S6)");
	if (new Set(all.map((b) => b.type)).size > 1) throw new Error("A malha de casca mistura elementos lineares e quadráticos");
	return all;
}
/** Blocos de faces de fronteira (triângulos e quadriláteros) de um grupo físico. */
const faceBlocks = (m, name) => physicalBlocks(m, name).filter((b) => isFaceType(b.type));
/** Blocos de linhas (line2/line3) de um grupo físico de arestas. */
const edgeBlocks = (m, name) => physicalBlocks(m, name).filter((b) => isLineType(b.type));
/** Elementos (nós pela ordem Gmsh) de uma lista de blocos, com o tipo de cada um. */
function* elementsOf(blocks) {
	for (const b of blocks) {
		const per = NODES_PER[b.type];
		for (let k = 0; k < b.conn.length; k += per) yield {
			type: b.type,
			nodes: b.conn.slice(k, k + per)
		};
	}
}
// src/sim/quality.ts
const sub = (a, b) => [
	a[0] - b[0],
	a[1] - b[1],
	a[2] - b[2]
];
const cross = (u, v) => [
	u[1] * v[2] - u[2] * v[1],
	u[2] * v[0] - u[0] * v[2],
	u[0] * v[1] - u[1] * v[0]
];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
/** Vizinhos de cada canto (3 arestas em sentido direto): hexaedro e tetraedro (numeração Gmsh = Abaqus). */
const HEX_CORNERS$2 = [
	[
		1,
		3,
		4
	],
	[
		2,
		0,
		5
	],
	[
		3,
		1,
		6
	],
	[
		0,
		2,
		7
	],
	[
		7,
		5,
		0
	],
	[
		4,
		6,
		1
	],
	[
		5,
		7,
		2
	],
	[
		6,
		4,
		3
	]
];
const TET_CORNERS = [
	[
		1,
		2,
		3
	],
	[
		2,
		0,
		3
	],
	[
		0,
		1,
		3
	],
	[
		2,
		1,
		0
	]
];
const HEX_EDGES$1 = [
	[0, 1],
	[1, 2],
	[2, 3],
	[3, 0],
	[4, 5],
	[5, 6],
	[6, 7],
	[7, 4],
	[0, 4],
	[1, 5],
	[2, 6],
	[3, 7]
];
const TET_EDGES$1 = [
	[0, 1],
	[1, 2],
	[2, 0],
	[0, 3],
	[1, 3],
	[2, 3]
];
/** Limites por omissão: os do Verify Mesh do Abaqus/CAE para ângulos, razão de aspeto e fator de forma; jacobiano e empeno como no Femap/NX. */
const QUALITY_LIMITS = {
	sj: [{
		min: 0,
		level: "error"
	}, {
		min: .2,
		level: "warning"
	}],
	ar: [{
		max: 10,
		level: "warning"
	}],
	minAngle: {
		hex: [{
			min: 10,
			level: "warning"
		}],
		tet: [{
			min: 5,
			level: "warning"
		}]
	},
	maxAngle: {
		hex: [{
			max: 160,
			level: "warning"
		}],
		tet: [{
			max: 170,
			level: "warning"
		}]
	},
	warp: [{
		max: 10,
		level: "warning"
	}],
	shape: [{
		min: 1e-4,
		level: "warning"
	}]
};
const X = /* @__PURE__ */ new Float64Array(24);
let cx = 0;
let cy = 0;
let cz = 0;
const Q = {
	sj: 0,
	ar: 0,
	minAngle: 0,
	maxAngle: 0,
	warp: 0,
	shape: 0,
	volume: 0
};
const norm = (x, y, z) => Math.sqrt(x * x + y * y + z * z);
/** (Pb − Pa) × (Pc − Pa) → cx, cy, cz. */
function crossAt(a, b, c) {
	const a3 = 3 * a, b3 = 3 * b, c3 = 3 * c;
	const ux = X[b3] - X[a3], uy = X[b3 + 1] - X[a3 + 1], uz = X[b3 + 2] - X[a3 + 2];
	const vx = X[c3] - X[a3], vy = X[c3 + 1] - X[a3 + 1], vz = X[c3 + 2] - X[a3 + 2];
	cx = uy * vz - uz * vy;
	cy = uz * vx - ux * vz;
	cz = ux * vy - uy * vx;
}
const dist$1 = (a, b) => norm(X[3 * b] - X[3 * a], X[3 * b + 1] - X[3 * a + 1], X[3 * b + 2] - X[3 * a + 2]);
/** (Pb − Pa) × (Pc − Pa) · (Pd − Pa). */
function triple(a, b, c, d) {
	crossAt(a, b, c);
	const a3 = 3 * a, d3 = 3 * d;
	return cx * (X[d3] - X[a3]) + cy * (X[d3 + 1] - X[a3 + 1]) + cz * (X[d3 + 2] - X[a3 + 2]);
}
const vecAngle = (ux, uy, uz, vx, vy, vz) => Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (norm(ux, uy, uz) * norm(vx, vy, vz) || 1)))) * 180 / Math.PI;
/** Ângulo no canto i entre Pp − Pi e Pn − Pi. */
function cornerAngle(i, p, n) {
	const i3 = 3 * i, p3 = 3 * p, n3 = 3 * n;
	return vecAngle(X[p3] - X[i3], X[p3 + 1] - X[i3 + 1], X[p3 + 2] - X[i3 + 2], X[n3] - X[i3], X[n3 + 1] - X[i3 + 1], X[n3 + 2] - X[i3 + 2]);
}
const HEX_TETS = [
	[
		0,
		1,
		2,
		6
	],
	[
		0,
		2,
		3,
		6
	],
	[
		0,
		3,
		7,
		6
	],
	[
		0,
		7,
		4,
		6
	],
	[
		0,
		4,
		5,
		6
	],
	[
		0,
		5,
		1,
		6
	]
];
/** Medidas do sólido em X (hexaedro: 8 cantos; tetraedro: 4) para Q (empeno só no hexaedro, forma só no tetraedro). */
function measureSolid(hex) {
	const C = hex ? HEX_CORNERS$2 : TET_CORNERS;
	let sj = Infinity;
	for (let i = 0; i < C.length; i++) {
		const [j, k, l] = C[i];
		const d = triple(i, j, k, l) / (dist$1(i, j) * dist$1(i, k) * dist$1(i, l) || 1);
		const s = hex ? d : Math.min(1, d * Math.SQRT2);
		if (s < sj) sj = s;
	}
	let minE = Infinity, maxE = -Infinity;
	for (const [a, b] of hex ? HEX_EDGES$1 : TET_EDGES$1) {
		const e = dist$1(a, b);
		if (e < minE) minE = e;
		if (e > maxE) maxE = e;
	}
	const faces = SOLIDS[hex ? 5 : 4].faces;
	let minAngle = 180, maxAngle = 0, warp = 0, maxArea = -Infinity;
	for (const f of faces) {
		const n = f.length;
		for (let i = 0; i < n; i++) {
			const a = cornerAngle(f[i], f[(i + n - 1) % n], f[(i + 1) % n]);
			if (a < minAngle) minAngle = a;
			if (a > maxAngle) maxAngle = a;
		}
		if (n === 4) {
			crossAt(f[0], f[1], f[2]);
			let ux = cx, uy = cy, uz = cz;
			crossAt(f[0], f[2], f[3]);
			const w1 = vecAngle(ux, uy, uz, cx, cy, cz);
			crossAt(f[1], f[2], f[3]);
			ux = cx;
			uy = cy;
			uz = cz;
			crossAt(f[1], f[3], f[0]);
			const w2 = vecAngle(ux, uy, uz, cx, cy, cz);
			if (w1 > warp) warp = w1;
			if (w2 > warp) warp = w2;
		} else if (!hex) {
			crossAt(f[0], f[1], f[2]);
			const area = norm(cx, cy, cz) / 2;
			if (area > maxArea) maxArea = area;
		}
	}
	Q.sj = sj;
	Q.minAngle = minAngle;
	Q.maxAngle = maxAngle;
	if (hex) {
		let volume = 0;
		for (const [a, b, c, d] of HEX_TETS) volume += triple(a, b, c, d) / 6;
		Q.ar = maxE / minE;
		Q.warp = warp;
		Q.volume = volume;
		return;
	}
	const volume = triple(0, 1, 2, 3) / 6, V = Math.abs(volume);
	const hmin = 3 * V / maxArea;
	Q.ar = maxE / (hmin || 1e-300) * Math.sqrt(2 / 3);
	const ax = X[3] - X[0], ay = X[4] - X[1], az = X[5] - X[2];
	const bx = X[6] - X[0], by = X[7] - X[1], bz = X[8] - X[2];
	const ex = X[9] - X[0], ey = X[10] - X[1], ez = X[11] - X[2];
	const aa = ax * ax + ay * ay + az * az, bb = bx * bx + by * by + bz * bz, ee = ex * ex + ey * ey + ez * ez;
	const nx = (by * ez - bz * ey) * aa + (ey * az - ez * ay) * bb + (ay * bz - az * by) * ee;
	const ny = (bz * ex - bx * ez) * aa + (ez * ax - ex * az) * bb + (az * bx - ax * bz) * ee;
	const nz = (bx * ey - by * ex) * aa + (ex * ay - ey * ax) * bb + (ax * by - ay * bx) * ee;
	const R = norm(nx, ny, nz) / (12 * V || 1e-300);
	Q.shape = V / (8 * Math.sqrt(3) * R ** 3 / 27);
	Q.volume = volume;
}
/** Medidas do triângulo em X para Q (a área fica em Q.volume). */
function measureTri() {
	crossAt(0, 1, 2);
	const a2 = norm(cx, cy, cz);
	const L0 = dist$1(0, 1), L1 = dist$1(1, 2), L2 = dist$1(2, 0);
	const s = Math.min(a2 / (L0 * L2 || 1), a2 / (L0 * L1 || 1), a2 / (L1 * L2 || 1));
	let minAngle = Infinity, maxAngle = -Infinity;
	for (let i = 0; i < 3; i++) {
		const a = cornerAngle(i, (i + 1) % 3, (i + 2) % 3);
		if (a < minAngle) minAngle = a;
		if (a > maxAngle) maxAngle = a;
	}
	const maxL = Math.max(L0, L1, L2), hmin = a2 / maxL;
	Q.sj = s / (Math.sqrt(3) / 2);
	Q.ar = hmin > 0 ? maxL / hmin * (Math.sqrt(3) / 2) : 1e6;
	Q.minAngle = minAngle;
	Q.maxAngle = maxAngle;
	Q.volume = a2 / 2;
}
function loadPoints(P, n) {
	for (let k = 0; k < n; k++) {
		X[3 * k] = P[k][0];
		X[3 * k + 1] = P[k][1];
		X[3 * k + 2] = P[k][2];
	}
}
/** Medidas de um elemento pelos cantos. */
function elementQuality(kind, P) {
	const hex = kind === "hex";
	loadPoints(P, hex ? 8 : 4);
	measureSolid(hex);
	return hex ? {
		sj: Q.sj,
		ar: Q.ar,
		minAngle: Q.minAngle,
		maxAngle: Q.maxAngle,
		warp: Q.warp,
		volume: Q.volume
	} : {
		sj: Q.sj,
		ar: Q.ar,
		minAngle: Q.minAngle,
		maxAngle: Q.maxAngle,
		shape: Q.shape,
		volume: Q.volume
	};
}
const LABELS = {
	sj: [
		"Jacobiano escalado",
		"",
		"all"
	],
	ar: [
		"Razão de aspeto",
		"",
		"all"
	],
	minAngle: [
		"Menor ângulo das faces",
		"°",
		"all"
	],
	maxAngle: [
		"Maior ângulo das faces",
		"°",
		"all"
	],
	warp: [
		"Empeno das faces",
		"°",
		"hex"
	],
	shape: [
		"Fator de forma (tetraedros)",
		"",
		"tet"
	]
};
/**
* Medidas de um triângulo de casca pelos cantos (sem sinal: a casca não tem lado de dentro): jacobiano
* escalado = menor seno dos cantos / sen 60° (1 no equilátero), razão de aspeto = maior aresta / menor
* altura · √3/2 (1 no equilátero), ângulos e área.
*/
function triangleQuality(P) {
	loadPoints(P, 3);
	measureTri();
	return {
		sj: Q.sj,
		ar: Q.ar,
		minAngle: Q.minAngle,
		maxAngle: Q.maxAngle,
		area: Q.volume
	};
}
/**
* Qualidade de toda a malha do caso: volume (grupos SOLID ou B1, B2, …) ou, com `shell`, os triângulos
* do grupo SHELL (limites dos tetraedros nos ângulos; `volume` passa a ser a área, mm²).
*/
function meshQuality(m, bodies, shell = false) {
	const blocks = shell ? shellBlocks(m) : solidBlocks(m, bodies);
	let total = 0;
	for (const b of blocks) total += b.conn.length / NODES_PER[b.type];
	let maxTag = 0;
	for (const t of m.nodes.keys()) if (t > maxTag) maxTag = t;
	const XYZ = new Float64Array(3 * (maxTag + 1));
	for (const [t, p] of m.nodes) {
		XYZ[3 * t] = p[0];
		XYZ[3 * t + 1] = p[1];
		XYZ[3 * t + 2] = p[2];
	}
	const used = new Uint8Array(maxTag + 1);
	let nUsed = 0;
	const KEYS = [
		"sj",
		"ar",
		"minAngle",
		"maxAngle",
		"warp",
		"shape"
	];
	const val = KEYS.map(() => new Float64Array(total)), kindOf = KEYS.map(() => new Uint8Array(total)), cnt = KEYS.map(() => 0);
	const push = (k, v, kind) => {
		val[k][cnt[k]] = v;
		kindOf[k][cnt[k]++] = kind;
	};
	const types = {};
	const perElement = new Array(total), perElementAr = new Array(total);
	const worst = [];
	let volume = 0, i = 0;
	for (const b of blocks) {
		const per = NODES_PER[b.type], n = b.conn.length / per;
		let key, nc, kind;
		if (shell) {
			key = b.type === 9 ? "tri6" : "tri3";
			nc = 3;
			kind = 1;
		} else {
			const st = SOLIDS[b.type];
			key = `${st.kind}${st.nodes}`;
			nc = st.corners;
			kind = st.kind === "hex" ? 0 : 1;
		}
		if (n === 0) continue;
		types[key] = (types[key] ?? 0) + n;
		const conn = b.conn;
		for (let base = 0; base < conn.length; base += per, i++) {
			for (let k = 0; k < per; k++) {
				const t = conn[base + k];
				if (!used[t]) {
					used[t] = 1;
					nUsed++;
				}
			}
			for (let k = 0; k < nc; k++) {
				const t3 = 3 * conn[base + k];
				X[3 * k] = XYZ[t3];
				X[3 * k + 1] = XYZ[t3 + 1];
				X[3 * k + 2] = XYZ[t3 + 2];
			}
			if (shell) measureTri();
			else measureSolid(kind === 0);
			volume += Q.volume;
			push(0, Q.sj, kind);
			push(1, Q.ar, kind);
			push(2, Q.minAngle, kind);
			push(3, Q.maxAngle, kind);
			if (!shell) {
				if (kind === 0) push(4, Q.warp, kind);
				else push(5, Q.shape, kind);
			}
			perElement[i] = Q.sj;
			perElementAr[i] = Q.ar;
			let pos = worst.length;
			while (pos > 0 && worst[pos - 1].sj > Q.sj) pos--;
			if (pos < 10) {
				let sx = 0, sy = 0, sz = 0;
				for (let k = 0; k < nc; k++) {
					sx += X[3 * k];
					sy += X[3 * k + 1];
					sz += X[3 * k + 2];
				}
				worst.splice(pos, 0, {
					element: i + 1,
					sj: Q.sj,
					ar: Q.ar,
					center: [
						sx / nc,
						sy / nc,
						sz / nc
					]
				});
				if (worst.length > 10) worst.pop();
			}
		}
	}
	const metrics = [];
	let errors = 0;
	KEYS.forEach((key, ki) => {
		const count = cnt[ki];
		if (!count) return;
		const v = val[ki], kd = kindOf[ki];
		const [label, unit, applies] = LABELS[key];
		const L = QUALITY_LIMITS[key];
		const limitsOf = (kind) => Array.isArray(L) ? L : L[kind];
		let hasHex = false, hasTet = false;
		for (let j = 0; j < count; j++) if (kd[j]) hasTet = true;
		else hasHex = true;
		const limits = hasHex !== hasTet ? limitsOf(hasTet ? "tet" : "hex") : limitsOf("hex");
		const LH = limitsOf("hex"), LT = limitsOf("tet");
		const fail = limits.map(() => 0);
		let min = Infinity, max = -Infinity, sum = 0;
		for (let j = 0; j < count; j++) {
			const x = v[j];
			if (x < min) min = x;
			if (x > max) max = x;
			sum += x;
			const LK = kd[j] ? LT : LH;
			for (let li = 0; li < limits.length; li++) {
				const l = LK[li];
				if (l && (l.min !== void 0 && x < l.min || l.max !== void 0 && x > l.max)) fail[li]++;
			}
		}
		limits.forEach((l, li) => {
			if (l.level === "error") errors += fail[li];
		});
		const range = key === "sj" ? [Math.min(0, min), 1] : key === "minAngle" || key === "maxAngle" ? [0, 180] : key === "shape" ? [0, 1] : [Math.min(min, 1), Math.max(max, 1 + 1e-9)];
		const r0 = range[0], span = range[1] - range[0];
		const edges = Array.from({ length: 11 }, (_, e) => r0 + span * e / 10);
		const counts = new Array(10).fill(0);
		for (let j = 0; j < count; j++) counts[Math.min(9, Math.max(0, Math.floor((v[j] - r0) / (span || 1) * 10)))]++;
		metrics.push({
			key,
			label,
			unit,
			applies,
			count,
			min,
			max,
			mean: sum / count,
			limits,
			fail,
			hist: {
				edges,
				counts
			}
		});
	});
	const notes = [];
	if (errors) notes.push(`${pl(errors, "elemento invertido ou degenerado", "elementos invertidos ou degenerados")} (jacobiano ≤ 0): o cálculo não é fiável — refaça a malha`);
	const warn = metrics.reduce((s, x) => s + x.limits.reduce((t, l, li) => t + (l.level === "warning" ? x.fail[li] : 0), 0), 0);
	if (warn) notes.push(`${pl(warn, "assinalamento", "assinalamentos")} de qualidade (elementos distorcidos): confirme se estão em zonas que importam para o resultado`);
	return {
		elements: total,
		nodes: nUsed,
		types,
		volume,
		metrics,
		perElement,
		perElementAr,
		worst,
		ok: errors === 0,
		notes
	};
}
/**
* Passo de tempo estável do explícito (diferenças centrais), com margem: 0,35·Lc/cd, Lc = V/Amáx
* (hexaedros) ou a menor altura 3V/Amáx (tetraedros), metade nos elementos quadráticos; cd =
* √(E(1−ν)/(ρ(1+ν)(1−2ν))) em mm/s (E em MPa, ρ em g/cm³). Abaixo do limite que o CalculiX calcula,
* para não ativar o escalamento seletivo de massa.
*/
function stableIncrement(m, materials) {
	let best = {
		dt: Infinity,
		element: 0,
		lc: 0
	};
	let el = 0;
	for (const mat of materials) {
		const rho = mat.density * 1e-9;
		const cd = Math.sqrt(mat.E * (1 - mat.nu) / (rho * (1 + mat.nu) * (1 - 2 * mat.nu)));
		for (const e of elementsOf(solidBlocks(m, [{ group: mat.group }]))) {
			el++;
			const st = SOLIDS[e.type];
			const P = e.nodes.slice(0, st.corners).map((n) => m.nodes.get(n));
			const V = Math.abs(elementQuality(st.kind, P).volume);
			const Amax = Math.max(...st.faces.map((f) => f.length === 3 ? len(cross(sub(P[f[1]], P[f[0]]), sub(P[f[2]], P[f[0]]))) / 2 : len(cross(sub(P[f[2]], P[f[0]]), sub(P[f[3]], P[f[1]]))) / 2));
			const lc = (st.kind === "tet" ? 3 : 1) * V / (Amax || 1e-300) * (st.order === 2 ? .5 : 1);
			const dt = .35 * lc / cd;
			if (dt < best.dt) best = {
				dt,
				element: el,
				lc
			};
		}
	}
	return best;
}
/**
* Passo estável do explícito numa casca (S3/S6): 0,35·Lc/c com Lc a menor altura do triângulo
* (metade nos quadráticos) e c = √(E/(ρ(1−ν²))) a velocidade das ondas de membrana em mm/s; num
* laminado, E é o maior módulo das camadas (a direção mais rápida manda no passo).
*/
function stableIncrementShell(m, mat) {
	let best = {
		dt: Infinity,
		element: 0,
		lc: 0
	};
	let el = 0;
	const c = Math.sqrt(mat.E / (mat.density * 1e-9 * (1 - mat.nu * mat.nu)));
	for (const e of elementsOf(shellBlocks(m))) {
		el++;
		const P = e.nodes.slice(0, 3).map((n) => m.nodes.get(n));
		const A = len(cross(sub(P[1], P[0]), sub(P[2], P[0]))) / 2;
		const hmax = Math.max(len(sub(P[1], P[0])), len(sub(P[2], P[1])), len(sub(P[0], P[2])));
		const lc = 2 * A / (hmax || 1e-300) * (e.type === 9 ? .5 : 1);
		const dt = .35 * lc / c;
		if (dt < best.dt) best = {
			dt,
			element: el,
			lc
		};
	}
	return best;
}
// src/sim/laminate.ts
/** Erro de uma camada ortotrópica fisicamente impossível, ou `null` se é válida. */
/** Constantes de engenharia 3D da camada, pela ordem do CalculiX: E1, E2, E3, ν12, ν13, ν23, G12, G13, G23. */
function plyConstants3D(p) {
	const e3 = p.e3 ?? p.e2, nu13 = p.nu13 ?? p.nu12, nu23 = p.nu23 ?? p.nu12;
	return [
		p.e1,
		p.e2,
		e3,
		p.nu12,
		nu13,
		nu23,
		p.g12,
		p.g13 ?? p.g12,
		p.g23 ?? p.e2 / (2 * (1 + p.nu12))
	];
}
/**
* Critério de extensão máxima nos eixos do material, com as extensões de rotura da Tabela C.6.
* Hipótese: a direção 2 usa os mesmos limites da direção 1 — exato para camadas equilibradas
* (WR, CSM, biaxiais), otimista para a direção transversal de uma UD. `null` sem extensões de rotura.
*/
function plyFailureIndex(p, strain12) {
	const s = p.strains;
	if (!s) return null;
	const [e1, e2, g] = strain12;
	const [index, mode] = [
		e1 >= 0 ? [e1 / (s.ut / 100), "tração 1"] : [-e1 / (s.uc / 100), "compressão 1"],
		e2 >= 0 ? [e2 / (s.ut / 100), "tração 2"] : [-e2 / (s.uc / 100), "compressão 2"],
		[Math.abs(g) / (s.gamma / 100), "corte 12"]
	].reduce((a, b) => b[0] > a[0] ? b : a);
	return {
		index,
		mode
	};
}
const FAILURE_MODES = [
	"tração 1",
	"compressão 1",
	"tração 2",
	"compressão 2",
	"corte 12"
];
/** Divide camadas em subcamadas até serem n (divide sempre a mais espessa); `of` é a camada de origem. */
function splitPlies(plies, n) {
	const c = plies.map(() => 1);
	for (let k = plies.length; k < n; k++) {
		let j = 0;
		plies.forEach((p, i) => {
			if (p.t / c[i] > plies[j].t / c[j]) j = i;
		});
		c[j]++;
	}
	return plies.flatMap((p, i) => Array.from({ length: c[i] }, () => ({
		ply: {
			...p,
			t: p.t / c[i]
		},
		of: i
	})));
}
/**
* Direções 1 e 2 do material de uma camada em casca, como na `*ORIENTATION` do CalculiX: eixo de
* referência a, b ⟂ a, e θ em torno do eixo 3 local. Exato quando a normal da casca é a × b (placa plana
* alinhada); nas cascas curvas é uma aproximação.
*/
function plyDirections(axis, theta) {
	const unit = (v) => {
		const l = Math.hypot(...v) || 1;
		return [
			v[0] / l,
			v[1] / l,
			v[2] / l
		];
	};
	const a = unit(axis), b = unit(Math.abs(a[2]) < .9 ? [
		-a[1],
		a[0],
		0
	] : [
		0,
		-a[2],
		a[1]
	]);
	const c = Math.cos(theta * Math.PI / 180), s = Math.sin(theta * Math.PI / 180);
	return [[
		0,
		1,
		2
	].map((k) => c * a[k] + s * b[k]), [
		0,
		1,
		2
	].map((k) => -s * a[k] + c * b[k])];
}
/**
* Índice de rotura de uma camada a partir do tensor das tensões em eixos globais (SXX, SYY, SZZ, SXY,
* SYZ, SZX, em MPa): roda para os eixos do material e passa a extensões em tensão plana.
*/
function plyStressFailure(p, stress, dirs) {
	if (!p.strains) return null;
	const [xx, yy, zz, xy, yz, zx] = stress;
	const S = [
		[
			xx,
			xy,
			zx
		],
		[
			xy,
			yy,
			yz
		],
		[
			zx,
			yz,
			zz
		]
	];
	const q = (u, v) => u.reduce((acc, ui, i) => acc + ui * v.reduce((t, vj, j) => t + S[i][j] * vj, 0), 0);
	const [d1, d2] = dirs, s1 = q(d1, d1), s2 = q(d2, d2), t12 = q(d1, d2);
	return plyFailureIndex(p, [
		s1 / p.e1 - p.nu12 * s2 / p.e1,
		s2 / p.e2 - p.nu12 * s1 / p.e1,
		t12 / p.g12
	]);
}
// src/sim/safe.ts
/**
* Texto do utilizador (nome do estudo, hipóteses, nomes de materiais) escrito nos ficheiros dos
* solvers. Tem de ficar numa só linha: uma mudança de linha num comentário do Gmsh (`// …`) deixaria
* escrever `System "…"` (executa comandos), no CalculiX um `*INCLUDE` e no SU2 uma chave do .cfg.
* Tira os caracteres de controlo (C0, DEL, C1 e os separadores de linha/parágrafo do Unicode).
*/
const safeText = (s, max = 200) => String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").slice(0, max);
/** Como `safeText`, mas só ASCII imprimível (code_aster e OpenRadioss leem os títulos em ASCII). */
const safeAscii = (s, max = 80) => String(s ?? "").replace(/[^\x20-\x7e]/g, "_").slice(0, max);
/** Nome entre aspas (grupos físicos do Gmsh): uma linha, sem aspas nem barras invertidas. */
const safeName = (s, max = 200) => safeText(s, max).replace(/["'\\]/g, "_");
// src/doc/material-model.ts
const col = (key, label, unit, help, scale = 1) => ({
	key,
	label,
	unit,
	help,
	scale
});
const MPA = (k, help) => col(k, k, "MPa", help);
const T_COL = col("T", "T", "°C", "temperatura do ponto (crescente)");
const ORTHO_KEYS = [
	"D1111",
	"D1122",
	"D2222",
	"D1133",
	"D2233",
	"D3333",
	"D1212",
	"D1313",
	"D2323"
];
/** ordem do CalculiX (triângulo superior da matriz 6×6, por colunas 11, 22, 33, 12, 13, 23) */
const ANISO_KEYS = [
	"D1111",
	"D1122",
	"D2222",
	"D1133",
	"D2233",
	"D3333",
	"D1112",
	"D2212",
	"D3312",
	"D1212",
	"D1113",
	"D2213",
	"D3313",
	"D1213",
	"D1313",
	"D1123",
	"D2223",
	"D3323",
	"D1223",
	"D1323",
	"D2323"
];
const HYPER_LABELS = {
	"neo-hooke": "Neo-Hooke",
	"mooney-rivlin": "Mooney-Rivlin",
	yeoh: "Yeoh",
	ogden: "Ogden",
	"arruda-boyce": "Arruda-Boyce",
	polynomial: "Polinomial",
	"reduced-polynomial": "Polinomial reduzido"
};
/** palavra-chave do *HYPERELASTIC */
const HYPER_CCX = {
	"neo-hooke": "NEO HOOKE",
	"mooney-rivlin": "MOONEY-RIVLIN",
	yeoh: "YEOH",
	ogden: "OGDEN",
	"arruda-boyce": "ARRUDA-BOYCE",
	polynomial: "POLYNOMIAL",
	"reduced-polynomial": "REDUCED POLYNOMIAL"
};
const hyperHasN = (m) => m === "ogden" || m === "polynomial" || m === "reduced-polynomial";
const D_HELP = "compressibilidade (1/MPa); 0 = incompressível, K₀ = 2/D1";
function hyperColumns(m, n) {
	const C = (i, j) => MPA(`C${i}${j}`, "coeficiente da energia (MPa)");
	const Ds = (k) => Array.from({ length: k }, (_, i) => col(`D${i + 1}`, `D${i + 1}`, "1/MPa", D_HELP));
	switch (m) {
		case "neo-hooke": return [MPA("C10", "μ₀/2 — borrachas 0,1–2 MPa"), ...Ds(1)];
		case "mooney-rivlin": return [
			MPA("C10", "μ₀ = 2(C10 + C01)"),
			MPA("C01", "μ₀ = 2(C10 + C01)"),
			...Ds(1)
		];
		case "yeoh": return [
			MPA("C10", "μ₀/2"),
			C(2, 0),
			C(3, 0),
			...Ds(3)
		];
		case "arruda-boyce": return [
			MPA("μ", "módulo de corte (MPa)"),
			col("λm", "λm", "", "estiramento de bloqueio da cadeia (> 1, típico 2–7)"),
			col("D", "D", "1/MPa", D_HELP)
		];
		case "ogden": return [...Array.from({ length: n }, (_, i) => [MPA(`μ${i + 1}`, "μ₀ = Σμi (MPa)"), col(`α${i + 1}`, `α${i + 1}`, "", "expoente (μi·αi > 0)")]).flat(), ...Ds(n)];
		case "reduced-polynomial": return [...Array.from({ length: n }, (_, i) => C(i + 1, 0)), ...Ds(n)];
		case "polynomial": {
			const cs = [];
			for (let s = 1; s <= n; s++) for (let j = 0; j <= s; j++) cs.push(C(s - j, j));
			return [...cs, ...Ds(n)];
		}
	}
}
/** Colunas de uma tabela (sem a da temperatura). */
function modelColumns(kind, type, n = 1) {
	switch (kind) {
		case "elastic":
			if (type === "engineering") return [
				...[
					"E1",
					"E2",
					"E3"
				].map((k) => MPA(k, "módulo na direção (aço ≈ 210 000, PRFV 10 000–40 000)")),
				...[
					"ν12",
					"ν13",
					"ν23"
				].map((k) => col(k, k, "", "coeficiente de Poisson (|ν12| < √(E1/E2))")),
				...[
					"G12",
					"G13",
					"G23"
				].map((k) => MPA(k, "módulo de corte no plano"))
			];
			if (type === "ortho") return ORTHO_KEYS.map((k) => MPA(k, "rigidez ortotrópica (matriz positiva definida)"));
			if (type === "aniso") return ANISO_KEYS.map((k) => MPA(k, "rigidez anisotrópica (matriz positiva definida)"));
			return [MPA("E", "módulo de Young (aço ≈ 210 000, alumínio ≈ 70 000)"), col("ν", "ν", "", "coeficiente de Poisson (metais 0,27–0,33)")];
		case "plastic": return [MPA("σ", "tensão verdadeira de escoamento"), col("εp", "εp", "", "deformação plástica (a 1.ª linha de cada T tem εp = 0)")];
		case "cyclic": return [MPA("σ0", "tamanho da superfície de cedência"), col("εp", "εp", "", "deformação plástica equivalente (começa em 0)")];
		case "deformation": return [
			MPA("E", "módulo de Young"),
			col("ν", "ν", "", "coeficiente de Poisson"),
			MPA("σ0", "tensão de referência (cedência)"),
			col("n", "n", "", "expoente de encruamento (> 1, metais 5–20)"),
			col("α", "α", "", "coeficiente de Ramberg-Osgood (típico 0,4–3/7)")
		];
		case "hyperelastic": return hyperColumns(type ?? "neo-hooke", n);
		case "foam": return [col("ε", "ε", "", "deformação nominal em compressão (0 na 1.ª linha, crescente, < 1)"), MPA("σ", "tensão nominal de compressão (0 na 1.ª linha, não desce)")];
		case "creep": return [
			col("A", "A", "MPa⁻ⁿ/s", "ε̇ = A·σⁿ·tᵐ (A > 0)"),
			col("n", "n", "", "expoente da tensão (> 0, metais 3–8)"),
			col("m", "m", "", "expoente do tempo (−1 < m ≤ 0; 0 = estacionária)")
		];
		case "expansion": return type === "ortho" ? [
			"α11",
			"α22",
			"α33"
		].map((k) => col(k, k, "10⁻⁶/K", "dilatação secante a partir de ZERO", 1e-6)) : [col("α", "α", "10⁻⁶/K", "dilatação secante (aço ≈ 12, alumínio ≈ 23)", 1e-6)];
		case "conductivity": return type === "ortho" ? [
			"k11",
			"k22",
			"k33"
		].map((k) => col(k, k, "W/(m·K)", "condutividade na direção")) : [col("k", "k", "W/(m·K)", "condutividade (aço ≈ 50, alumínio ≈ 160)")];
		case "specificHeat": return [col("cp", "cp", "J/(kg·K)", "calor específico (aço ≈ 460)", 1e6)];
		case "density": return [col("ρ", "ρ", "g/cm³", "massa volúmica (aço 7,85, alumínio 2,70)", 1e-9)];
		case "failure": return failureColumns(type ?? "johnson");
	}
}
const EF = "deformação plástica de rotura";
function failureColumns(t) {
	switch (t) {
		case "johnson": return [
			col("D1", "D1", "", "εf = [D1 + D2·exp(D3·η)]·[1 + D4·ln(ε̇/ε̇0)]·[1 + D5·T*]"),
			col("D2", "D2", "", "εf = [D1 + D2·exp(D3·η)]… (D1 + D2 > 0)"),
			col("D3", "D3", "", "expoente da triaxialidade η (habitualmente negativo)"),
			col("D4", "D4", "", "efeito da velocidade de deformação (0 = sem efeito)"),
			col("D5", "D5", "", "efeito da temperatura (sem efeito numa análise isotérmica)"),
			col("ε̇0", "ε̇0", "1/s", "velocidade de deformação de referência (> 0 se D4 ≠ 0)")
		];
		case "tab": return [col("η", "η", "", "triaxialidade σm/σeq (crescente; tração uniaxial 1/3, corte 0)"), col("εf", "εf", "", `${EF} para essa triaxialidade`)];
		case "biquad": return [
			col("c1", "c1", "", `${EF} em compressão uniaxial (η = −1/3)`),
			col("c2", "c2", "", `${EF} em corte (η = 0)`),
			col("c3", "c3", "", `${EF} em tração uniaxial (η = 1/3)`),
			col("c4", "c4", "", `${EF} em deformação plana (η = 1/√3)`),
			col("c5", "c5", "", `${EF} em tração biaxial (η = 2/3)`)
		];
		case "maxStress": return [MPA("σmax", "rompe quando a tensão principal máxima atinge σmax")];
		case "hashin":
		case "puck": return [
			MPA("Xt", "resistência à tração na direção das fibras"),
			MPA("Xc", "resistência à compressão na direção das fibras"),
			MPA("Yt", "resistência à tração transversal"),
			MPA("Yc", "resistência à compressão transversal"),
			MPA("S", "resistência ao corte no plano")
		];
	}
}
const FAILURE_LABEL = {
	johnson: "Johnson-Cook",
	tab: "tabelado εf(η)",
	biquad: "biquadrático",
	maxStress: "tensão máxima",
	hashin: "Hashin",
	puck: "Puck"
};
/** Critérios que o OpenRadioss escreve para sólidos (os outros só ficam guardados). */
const failureExported = (t) => t !== "hashin" && t !== "puck";
/** Leis constitutivas sem o critério de rotura (o que os outros solvers teriam de exportar). */
function withoutFailure(m) {
	if (!m?.failure) return m;
	const { failure: _f, ...rest } = m;
	return rest;
}
/** Leis que só o OpenRadioss exporta (Johnson-Cook, espuma), em texto para os avisos dos outros solvers; "" se nenhuma. */
function radiossOnlyLaws(m) {
	return [m?.johnsonCook && "Johnson-Cook", m?.foam && "espuma"].filter(Boolean).join(", ");
}
/** Sem o Johnson-Cook nem a espuma (que só o OpenRadioss exporta por inteiro, com aviso próprio). */
function withoutRadiossLaws(m) {
	const w = withoutFailure(m);
	if (!w?.johnsonCook && !w?.foam) return w;
	const { johnsonCook: _j, foam: _f, ...rest } = w;
	return rest;
}
/** Colunas com a da temperatura no fim, se ativa. */
const tableColumns = (kind, b, type, n) => [...modelColumns(kind, type, n), ...b.temperature ? [T_COL] : []];
Object.keys(HYPER_LABELS);
/**
* Curva σ–εp (σ em MPa) do Johnson-Cook à velocidade de referência (ε̇ = ε̇0) e a Troom: os fatores de
* taxa e de temperatura valem 1 e fica σ = A + B·εpⁿ. É a única parte que um solver sem JC (CalculiX,
* *PLASTIC isotrópico) consegue usar; a dependência da taxa e da temperatura perde-se.
* Pontos de εp = 0 até `epMax`, mais densos no início (onde a curva muda mais).
*/
function johnsonCookCurve(j, epMax = .5, points = 12) {
	const out = [[j.A, 0]];
	for (let i = 1; i < points; i++) {
		const ep = epMax * (i / (points - 1)) ** 2;
		out.push([j.A + j.B * ep ** j.n, ep]);
	}
	return out;
}
Object.keys(FAILURE_LABEL);
/** Há algum bloco definido? (um objeto vazio não conta) */
const hasModels = (m) => !!m && Object.values(m).some((v) => v !== void 0);
const ELASTIC_LABEL = {
	iso: "isotrópico",
	engineering: "constantes de engenharia",
	ortho: "ortotrópico",
	aniso: "anisotrópico"
};
const HARDENING_LABEL = {
	isotropic: "isotrópico",
	kinematic: "cinemático",
	combined: "combinado"
};
const withT = (b) => b.temperature ? ` em T (${b.rows.length} linhas)` : "";
/** Resumo curto (pt-PT) das leis avançadas, para as hipóteses do relatório; "" se não houver. */
function modelsSummary(m) {
	if (!hasModels(m)) return "";
	const s = [];
	if (m.hyperelastic) s.push(`hiperelástico ${HYPER_LABELS[m.hyperelastic.model]}${hyperHasN(m.hyperelastic.model) ? ` N=${m.hyperelastic.n ?? 1}` : ""}${withT(m.hyperelastic)}`);
	if (m.elastic) s.push(`elástico ${ELASTIC_LABEL[m.elastic.type]}${withT(m.elastic)}`);
	if (m.orientation) s.push(`orientação ${m.orientation.type === "cyl" ? "cilíndrica" : "retangular"}`);
	if (m.plastic) s.push(`plástico ${HARDENING_LABEL[m.plastic.hardening]} (${m.plastic.rows.length} pontos σ–εp${m.plastic.temperature ? " em T" : ""}${m.plastic.cyclic ? ", cíclico" : ""})`);
	if (m.johnsonCook) s.push(`Johnson-Cook (A = ${m.johnsonCook.A} MPa, B = ${m.johnsonCook.B} MPa, n = ${m.johnsonCook.n}, C = ${m.johnsonCook.C}, m = ${m.johnsonCook.m})`);
	if (m.deformation) s.push("plasticidade de deformação (Ramberg-Osgood)");
	if (m.creep) s.push("fluência Norton (só numa estática com «Fluência» ligada)");
	if (m.foam) s.push(`espuma tabelada (${m.foam.rows.length} pontos, E0 = ${m.foam.E0} MPa; só OpenRadioss)`);
	if (m.expansion) s.push(`dilatação ${m.expansion.type === "ortho" ? "ortotrópica" : "isotrópica"}${withT(m.expansion)}${m.expansion.zero !== void 0 ? `, ZERO = ${m.expansion.zero} °C` : ""}`);
	if (m.conductivity) s.push(`condutividade ${m.conductivity.type === "ortho" ? "ortotrópica" : "isotrópica"}${withT(m.conductivity)}`);
	if (m.specificHeat) s.push(`calor específico${withT(m.specificHeat)}`);
	if (m.density) s.push(`massa volúmica${withT(m.density)}`);
	if (m.failure) s.push(`rotura ${FAILURE_LABEL[m.failure.type]}${m.failure.erode ? " com erosão" : ""}${m.failure.lc ? `, lc = ${m.failure.lc} mm` : ""}${failureExported(m.failure.type) ? "" : " (só guardado)"}`);
	if (m.damping) s.push(`amortecimento de Rayleigh α = ${m.damping.alpha}, β = ${m.damping.beta}`);
	return s.join("; ");
}
// src/sim/material-deck.ts
/** Linhas de dados: cada coluna × a sua escala, no máximo 8 valores por linha (limite do ccx). */
function dataLines(b, cols, fmt) {
	const out = [];
	for (const r of b.rows) {
		const v = r.map((x, i) => fmt(x * (cols[i]?.scale ?? 1)));
		for (let k = 0; k < v.length; k += 8) out.push(v.slice(k, k + 8).join(", "));
	}
	return out;
}
const table = (kind, b, ctx, type, n) => dataLines(b, tableColumns(kind, b, type, n), ctx.fmt);
/** Elástico isotrópico (E, ν [, T]) reescrito como constantes de engenharia (E E E ν ν ν G G G [, T]). */
function isoAsEngineering(rows, temperature) {
	return rows.map((r) => {
		const [E, nu] = r, G = E / (2 * (1 + nu));
		return [
			E,
			E,
			E,
			nu,
			nu,
			nu,
			G,
			G,
			G,
			...temperature ? [r[2]] : []
		];
	});
}
function materialModelCards(name, mat, ctx) {
	const m = mat.models;
	const { fmt, warnings } = ctx;
	const L = [];
	const who = `Material ${mat.name}`;
	let pre = [], section = "";
	if (m.orientation) {
		if (ctx.shell) warnings.push(`${who}: a orientação do material não se aplica às cascas (usa a das camadas) — ignorada`);
		else {
			const { type, a, b } = m.orientation;
			pre = [`*ORIENTATION, NAME=OR_${name}, SYSTEM=${type === "cyl" ? "CYLINDRICAL" : "RECTANGULAR"}`, [...a, ...b].map(fmt).join(", ")];
			section = `, ORIENTATION=OR_${name}`;
		}
	}
	const density = () => {
		if (m.density) L.push("*DENSITY", ...table("density", m.density, ctx));
		else L.push("*DENSITY", fmt(mat.density * 1e-9));
	};
	if (m.foam) warnings.push(`${who}: a espuma só entra no OpenRadioss — ignorada`);
	if (m.creep && !ctx.creep) warnings.push(`${who}: a fluência (Norton) só entra numa estática com «Fluência» ligada — ignorada`);
	if (ctx.thermal) {
		if (m.conductivity) L.push(m.conductivity.type === "ortho" ? "*CONDUCTIVITY, TYPE=ORTHO" : "*CONDUCTIVITY", ...table("conductivity", m.conductivity, ctx, m.conductivity.type));
		else {
			if (!(mat.k > 0)) throw new Error(`Térmico: o material ${mat.name} não tem condutividade térmica k`);
			L.push("*CONDUCTIVITY", fmt(mat.k));
		}
		if (m.specificHeat) {
			L.push("*SPECIFIC HEAT", ...table("specificHeat", m.specificHeat, ctx));
			density();
		}
		return {
			pre,
			lines: L,
			section
		};
	}
	const deformation = !!m.deformation && ctx.plasticity && !m.hyperelastic;
	const jc = m.johnsonCook;
	const jcUsed = !!jc && ctx.plasticity && !m.hyperelastic && !deformation && !m.plastic;
	if (jc && !jcUsed) warnings.push(`${who}: Johnson-Cook ignorado — ${!ctx.plasticity ? "só entra com «Plasticidade» ligada" : "já há outra lei plástica ou hiperelástica"}`);
	if (jcUsed) warnings.push(`${who}: Johnson-Cook no CalculiX só como curva σ = A + B·εpⁿ (até εp = 0,5) — sem efeito da taxa nem da temperatura`);
	if (m.deformation && !ctx.plasticity) warnings.push(`${who}: a plasticidade por deformação (Ramberg-Osgood) só entra com «Plasticidade» ligada — calculado elástico`);
	if (m.hyperelastic) {
		const h = m.hyperelastic, n = h.n ?? 1;
		L.push(`*HYPERELASTIC, ${HYPER_CCX[h.model]}${hyperHasN(h.model) ? `, N=${n}` : ""}`, ...table("hyperelastic", h, ctx, h.model, n));
	} else if (deformation) L.push("*DEFORMATION PLASTICITY", ...table("deformation", m.deformation, ctx));
	else {
		const e = m.elastic;
		const isoRows = e && e.type !== "iso" ? void 0 : e ? e.rows : [[mat.E, mat.nu]];
		if (m.expansion?.type === "ortho" && isoRows) {
			L.push("** α ortotrópico: elástico isotrópico escrito como constantes de engenharia", "*ELASTIC, TYPE=ENGINEERING CONSTANTS");
			const t = !!e?.temperature;
			L.push(...dataLines({
				rows: isoAsEngineering(isoRows, t),
				temperature: t
			}, tableColumns("elastic", {
				rows: [],
				temperature: t
			}, "engineering"), fmt));
		} else if (!e) L.push("*ELASTIC", `${fmt(mat.E)}, ${fmt(mat.nu)}`);
		else {
			const kw = {
				iso: "",
				engineering: ", TYPE=ENGINEERING CONSTANTS",
				ortho: ", TYPE=ORTHO",
				aniso: ", TYPE=ANISO"
			}[e.type];
			L.push(`*ELASTIC${kw}`, ...table("elastic", e, ctx, e.type));
		}
	}
	density();
	if (ctx.dynamic) {
		const d = m.damping ?? ctx.dynamic;
		if (d.alpha || d.beta) L.push(`*DAMPING, ALPHA=${fmt(d.alpha)}, BETA=${fmt(d.beta)}`);
	} else if (m.damping && (m.damping.alpha || m.damping.beta)) warnings.push(`${who}: o amortecimento só entra nas análises dinâmicas`);
	if (m.expansion) {
		const x = m.expansion, zero = x.zero ?? ctx.tRef;
		L.push(`*EXPANSION${x.type === "ortho" ? ", TYPE=ORTHO" : ""}${zero !== void 0 ? `, ZERO=${fmt(zero)}` : ""}`, ...table("expansion", x, ctx, x.type));
	} else if (mat.alpha) L.push(ctx.tRef !== void 0 ? `*EXPANSION, ZERO=${fmt(ctx.tRef)}` : "*EXPANSION", fmt(mat.alpha));
	if (m.specificHeat) L.push("*SPECIFIC HEAT", ...table("specificHeat", m.specificHeat, ctx));
	if (ctx.plasticity && !m.hyperelastic && !deformation) {
		const p = m.plastic;
		if (p) {
			L.push(`*PLASTIC${p.hardening === "kinematic" ? ", HARDENING=KINEMATIC" : p.hardening === "combined" ? ", HARDENING=COMBINED" : ""}`, ...table("plastic", p, ctx));
			if (p.hardening === "combined" && p.cyclic) L.push("*CYCLIC HARDENING", ...table("cyclic", p.cyclic, ctx));
		} else if (jc) L.push("*PLASTIC", ...johnsonCookCurve(jc).map(([s, ep]) => `${fmt(s)}, ${fmt(ep)}`));
		else {
			if (!(mat.yield > 0)) throw new Error(`Plasticidade: o material ${mat.name} não tem tensão de cedência`);
			if (mat.plasticCurve?.length) L.push("*PLASTIC", ...mat.plasticCurve.map(([s, ep]) => `${fmt(s)}, ${fmt(ep)}`));
			else {
				const Et = mat.tangent ?? 0, Hp = mat.E * Et / (mat.E - Et);
				L.push("*PLASTIC", `${fmt(mat.yield)}, 0.`, `${fmt(mat.yield + Hp)}, 1.`);
			}
		}
	}
	if (ctx.creep && m.creep) {
		const why = creepBlocker(m);
		if (why) throw new Error(`Fluência: o material ${mat.name} ${why}`);
		L.push("*CREEP, LAW=NORTON", ...table("creep", m.creep, ctx));
	}
	return {
		pre,
		lines: L,
		section
	};
}
/** Porque é que a fluência de Norton não se combina com as leis do material (ou undefined se combina). */
function creepBlocker(m) {
	if (m.hyperelastic) return "é hiperelástico (a fluência de Norton só se combina com o elástico isotrópico)";
	if (m.deformation) return "usa plasticidade por deformação (Ramberg-Osgood), que não se combina com a fluência";
	if (m.elastic && m.elastic.type !== "iso") return "tem elástico não isotrópico (a fluência de Norton só se combina com o elástico isotrópico)";
	if (m.expansion?.type === "ortho") return "tem dilatação ortotrópica (escrita como elástico não isotrópico, incompatível com a fluência)";
}
/** O material (ou algum dos corpos) é hiperelástico? */
const isHyperelastic = (mat) => !!mat?.models?.hyperelastic;
// src/sim/fatigue.ts
const SN_CORRECTIONS = [
	"none",
	"goodman",
	"gerber",
	"soderberg",
	"swt"
];
const EN_CORRECTIONS = [
	"none",
	"morrow",
	"swt"
];
const DEFAULT_INFINITE_LIFE = 1e9;
const fin = (x) => typeof x === "number" && Number.isFinite(x);
/** Erros das opções de fadiga de um estudo face a um material (vazio = pode calcular-se). */
function fatigueOptionErrors(o, mat) {
	const e = [];
	const f = mat.fatigue;
	if (!f) return [`${mat.name}: sem dados de fadiga.`];
	const [kmin, kmax] = o.loading;
	if (!fin(kmin) || !fin(kmax) || kmin === kmax) e.push("Os fatores de carga mínimo e máximo têm de ser números diferentes.");
	if (!fin(o.cycles) || o.cycles <= 0) e.push("Os ciclos de projeto têm de ser positivos.");
	if (o.strengthFactor !== void 0 && (!fin(o.strengthFactor) || o.strengthFactor <= 0 || o.strengthFactor > 1)) e.push("O fator de resistência tem de estar em ]0, 1].");
	if (o.method === "sn") {
		if (!SN_CORRECTIONS.includes(o.correction)) e.push(`A correção ${o.correction} não se aplica ao método S-N.`);
		if (!f.sn && !f.en) e.push(`${mat.name}: sem curva S-N nem constantes de Basquin (ε-N).`);
	} else {
		if (!EN_CORRECTIONS.includes(o.correction)) e.push(`A correção ${o.correction} não se aplica ao método ε-N.`);
		if (o.strengthFactor !== void 0 && o.strengthFactor !== 1) e.push("O fator de resistência só se aplica ao método S-N.");
		if (!f.en) e.push(`${mat.name}: sem constantes ε-N.`);
	}
	if ((o.correction === "goodman" || o.correction === "gerber") && !f.su) e.push(`${mat.name}: a correção ${o.correction} precisa da tensão de rotura Su.`);
	if (o.correction === "soderberg" && !mat.yield) e.push(`${mat.name}: a correção de Soderberg precisa da tensão de cedência.`);
	if (o.method === "sn" && f.sn && (f.sn.ratio ?? -1) !== -1 && o.correction === "none") e.push(`${mat.name}: a curva S-N é a R = ${f.sn.ratio}; escolha uma correção de tensão média para a converter.`);
	return e;
}
/** Valores próprios de um tensor simétrico [xx, yy, zz, xy, yz, xz], por ordem decrescente (solução trigonométrica). */
function principalStresses(v) {
	const [a, b, c, d, e, f] = v;
	const q = (a + b + c) / 3;
	const p1 = d * d + e * e + f * f;
	const p2 = (a - q) ** 2 + (b - q) ** 2 + (c - q) ** 2 + 2 * p1;
	const p = Math.sqrt(p2 / 6);
	if (p < 1e-12 * (Math.abs(q) + 1)) return [
		q,
		q,
		q
	];
	const A = a - q, B = b - q, C = c - q;
	const det = A * (B * C - e * e) - d * (d * C - e * f) + f * (d * e - B * f);
	const r = Math.max(-1, Math.min(1, det / (2 * p * p * p)));
	const phi = Math.acos(r) / 3;
	const l1 = q + 2 * p * Math.cos(phi);
	const l3 = q + 2 * p * Math.cos(phi + 2 * Math.PI / 3);
	return [
		l1,
		3 * q - l1 - l3,
		l3
	];
}
/** Tensão equivalente com sinal de um tensor (MPa). */
function equivalentStress(v, mode) {
	const [l1, , l3] = principalStresses(v);
	const big = Math.abs(l3) > Math.abs(l1) ? l3 : l1;
	if (mode === "principal") return big;
	const vm = Math.sqrt(.5 * ((v[0] - v[1]) ** 2 + (v[1] - v[2]) ** 2 + (v[2] - v[0]) ** 2) + 3 * (v[3] ** 2 + v[4] ** 2 + v[5] ** 2));
	return big < 0 ? -vm : vm;
}
/** Amplitude e média do ciclo num nó com tensão equivalente σeq sob a carga unitária. */
function cycleOf(seq, loading, scale = 1) {
	const [kmin, kmax] = loading;
	return {
		sa: scale * Math.abs(kmax - kmin) * Math.abs(seq) / 2,
		sm: scale * (kmax + kmin) * seq / 2
	};
}
/**
* Amplitude equivalente totalmente alternada σar (MPa) de um ciclo (σa, σm) segundo a correção de tensão média.
* A média de compressão ignora-se (do lado da segurança) exceto em SWT, que usa σmax.
* Devolve Infinity quando o nó rompe (σm ≥ Su, Sy) e 0 quando não há dano (SWT com σmax ≤ 0).
*/
function equivalentAmplitude(sa, sm, correction, su, sy) {
	const m = Math.max(0, sm);
	switch (correction) {
		case "goodman": return m >= su ? Infinity : sa / (1 - m / su);
		case "gerber": return m >= su ? Infinity : sa / (1 - (m / su) ** 2);
		case "soderberg": return m >= sy ? Infinity : sa / (1 - m / sy);
		case "swt": {
			const smax = sa + sm;
			return smax <= 0 ? 0 : Math.sqrt(smax * sa);
		}
		default: return sa;
	}
}
/** Curva S-N totalmente alternada (R = −1), ordenada por N, já com a conversão de razão e o fator de resistência. */
function reversedCurve(f, correction, strengthFactor = 1, sy) {
	const sn = f.sn;
	const R = sn.ratio ?? -1;
	return [...sn.points].sort((a, b) => a[0] - b[0]).map(([n, s]) => {
		return [n, strengthFactor * equivalentAmplitude(s, R === -1 ? 0 : s * (1 + R) / (1 - R), correction, f.su?.value, sy)];
	});
}
/** Vida (ciclos) na curva S-N log-log para uma amplitude totalmente alternada σar; cauda plana = limite de fadiga. */
function snLife(curve, sar, infiniteLife = DEFAULT_INFINITE_LIFE) {
	if (!(sar > 0)) return infiniteLife;
	if (!Number.isFinite(sar)) return 1;
	if (sar <= curve[curve.length - 1][1]) return infiniteLife;
	const L = Math.log10;
	let k = curve.findIndex((p) => p[1] < sar);
	let i = k - 1;
	if (k === 0) {
		const j = curve.findIndex((p) => p[1] < curve[0][1]);
		if (j < 0) return 1;
		i = 0;
		k = j;
	}
	const [n0, s0] = curve[i], [n1, s1] = curve[k];
	const t = (L(sar) - L(s0)) / (L(s1) - L(s0));
	const life = 10 ** (L(n0) + t * (L(n1) - L(n0)));
	return Math.min(infiniteLife, Math.max(1, life));
}
/** Vida por Basquin σar = σf'(2N)^b (ciclos). */
function basquinLife(sf, b, sar, infiniteLife = DEFAULT_INFINITE_LIFE) {
	if (!(sar > 0)) return infiniteLife;
	if (!Number.isFinite(sar)) return 1;
	return Math.min(infiniteLife, Math.max(1, (sar / sf) ** (1 / b) / 2));
}
/** Ramberg-Osgood cíclica ε(σ) = σ/E + (σ/K')^(1/n'), elástica sem K'/n'. */
function cyclicStrain(s, E, Kp, np) {
	const el = s / E;
	return Kp && np ? el + Math.sign(s) * (Math.abs(s) / Kp) ** (1 / np) : el;
}
/** Regra de Neuber: tensão local σ com σ·ε(σ) = σe²/E (mesmo sinal de σe). */
function neuberStress(se, E, Kp, np) {
	if (!Kp || !np || se === 0) return se;
	const target = se * se / E, a = Math.abs(se);
	let lo = 0, hi = a;
	for (let it = 0; it < 100; it++) {
		const mid = (lo + hi) / 2;
		if (mid * cyclicStrain(mid, E, Kp, np) < target) lo = mid;
		else hi = mid;
	}
	return Math.sign(se) * (lo + hi) / 2;
}
/** Vida ε-N (ciclos) de um ciclo elástico (σa, σm) com Neuber, pela correção de tensão média. */
function enLife(en, E, sae, sme, correction, infiniteLife = DEFAULT_INFINITE_LIFE) {
	if (!(sae > 0)) return infiniteLife;
	const { sf, b, ef, c, Kp, np } = en;
	const sa = neuberStress(sae, E, Kp, np);
	const ea = cyclicStrain(sa, E, Kp, np);
	const smax = neuberStress(sae + sme, E, Kp, np);
	const sm = smax - sa;
	let g, target;
	if (correction === "swt") {
		if (smax <= 0) return infiniteLife;
		target = smax * ea;
		g = (x) => sf * sf / E * 10 ** (2 * b * x) + sf * ef * 10 ** ((b + c) * x);
	} else {
		const m = correction === "morrow" ? Math.max(0, sm) : 0;
		if (m >= sf) return 1;
		target = ea;
		g = (x) => (sf - m) / E * 10 ** (b * x) + ef * 10 ** (c * x);
	}
	const xmax = Math.log10(2 * infiniteLife);
	if (g(xmax) >= target) return infiniteLife;
	if (g(0) <= target) return 1;
	let lo = 0, hi = xmax;
	for (let it = 0; it < 80; it++) {
		const mid = (lo + hi) / 2;
		if (g(mid) > target) lo = mid;
		else hi = mid;
	}
	return Math.min(infiniteLife, Math.max(1, 10 ** ((lo + hi) / 2) / 2));
}
/** Calculador de vida para um material e opções: σeq (carga unitária) e escala da carga → vida (ciclos). */
function lifeModel(mat, o) {
	const f = mat.fatigue;
	const inf = o.infiniteLife ?? 1e9;
	if (o.method === "en") {
		const en = f.en;
		return (seq, scale = 1) => {
			const { sa, sm } = cycleOf(seq, o.loading, scale);
			return enLife(en, mat.E, sa, sm, o.correction, inf);
		};
	}
	const sfac = o.strengthFactor ?? 1;
	const curve = f.sn ? reversedCurve(f, o.correction, sfac, mat.yield) : void 0;
	return (seq, scale = 1) => {
		const { sa, sm } = cycleOf(seq, o.loading, scale);
		const sar = equivalentAmplitude(sa, sm, o.correction, f.su?.value, mat.yield);
		return curve ? snLife(curve, sar, inf) : basquinLife(sfac * f.en.sf, f.en.b, sar, inf);
	};
}
/**
* Fator de segurança à fadiga: escala da carga com vida = ciclos de projeto, limitado a FATIGUE_FS_CAP.
* O ciclo é linear em σeq·escala (cycleOf), por isso a vida só depende de σeq·escala: basta achar, uma vez por
* material, a tensão crítica σc± (vida = ciclos) para σeq > 0 e σeq < 0; FS = σc/|σeq|. Evita uma bissecção por nó.
*/
function fatigueSafetyModel(life, cycles) {
	const crit = (sign) => {
		const ok = (x) => life(sign * x) >= cycles;
		let lo, hi;
		if (ok(1)) {
			lo = 1;
			hi = 2;
			while (ok(hi)) {
				if (hi > 0xe8d4a51000) return Infinity;
				lo = hi;
				hi *= 2;
			}
		} else {
			hi = 1;
			lo = .5;
			while (!ok(lo)) {
				if (lo < 1e-12) return 0;
				hi = lo;
				lo /= 2;
			}
		}
		for (let it = 0; it < 60; it++) {
			const mid = (lo + hi) / 2;
			if (ok(mid)) lo = mid;
			else hi = mid;
		}
		return (lo + hi) / 2;
	};
	const cp = crit(1), cn = crit(-1);
	return (seq) => seq === 0 ? 10 : Math.min(10, (seq > 0 ? cp : cn) / Math.abs(seq));
}
function fatigueModel(mat, o) {
	const life = lifeModel(mat, o);
	return {
		life,
		fs: fatigueSafetyModel(life, o.cycles)
	};
}
/** Vida, dano de Miner e fator de segurança num nó (tensor sob a carga aplicada). */
function nodeFatigue(v, m, o) {
	const seq = equivalentStress(v, o.equivalent);
	const L = m.life(seq);
	return {
		life: L,
		damage: L >= (o.infiniteLife ?? 1e9) ? 0 : o.cycles / L,
		fs: m.fs(seq)
	};
}
// src/sim/post-volume.ts
const B64C = Uint8Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", (c) => c.charCodeAt(0));
const B64I = /* @__PURE__ */ new Uint8Array(128);
for (let i = 0; i < 64; i++) B64I[B64C[i]] = i;
function bytesToB64(u) {
	const n = u.length, out = new Uint8Array(4 * Math.ceil(n / 3));
	let o = 0, i = 0;
	for (; i + 2 < n; i += 3) {
		const x = u[i] << 16 | u[i + 1] << 8 | u[i + 2];
		out[o++] = B64C[x >> 18];
		out[o++] = B64C[x >> 12 & 63];
		out[o++] = B64C[x >> 6 & 63];
		out[o++] = B64C[x & 63];
	}
	if (i < n) {
		const x = u[i] << 16 | (i + 1 < n ? u[i + 1] : 0) << 8;
		out[o++] = B64C[x >> 18];
		out[o++] = B64C[x >> 12 & 63];
		out[o++] = i + 1 < n ? B64C[x >> 6 & 63] : 61;
		out[o++] = 61;
	}
	return new TextDecoder().decode(out);
}
const f32ToB64 = (a) => bytesToB64(new Uint8Array(Float32Array.from(a).buffer));
const i32ToB64 = (a) => bytesToB64(new Uint8Array(Int32Array.from(a).buffer));
/** Nós por elemento nos tipos suportados (numeração do Gmsh). */
const VOLUME_NPE = {
	4: 4,
	11: 10,
	5: 8,
	17: 20
};
/** Monta o pacote a partir de arrays já na ordem dos nós do volume. */
function volumePayload(coords, elems, fields, disp) {
	const byType = /* @__PURE__ */ new Map();
	for (const e of elems) {
		let c = byType.get(e.type);
		if (!c) byType.set(e.type, c = []);
		for (let i = 0; i < e.nodes.length; i++) c.push(e.nodes[i]);
	}
	return {
		nodes: coords.length / 3,
		coords: f32ToB64(coords),
		types: [...byType].map(([type, c]) => ({
			type,
			conn: i32ToB64(c)
		})),
		fields: fields.map((f) => f ? f32ToB64(f) : null),
		disp: disp.map((d) => d ? f32ToB64(d) : null)
	};
}
const HEX6 = [
	0,
	1,
	2,
	6,
	0,
	2,
	3,
	6,
	0,
	3,
	7,
	6,
	0,
	7,
	4,
	6,
	0,
	4,
	5,
	6,
	0,
	5,
	1,
	6
];
const HEX_CORNERS$1 = [
	[
		0,
		0,
		0
	],
	[
		1,
		0,
		0
	],
	[
		1,
		1,
		0
	],
	[
		0,
		1,
		0
	],
	[
		0,
		0,
		1
	],
	[
		1,
		0,
		1
	],
	[
		1,
		1,
		1
	],
	[
		0,
		1,
		1
	]
];
const HEX20_EDGES = [
	[0, 1],
	[0, 3],
	[0, 4],
	[1, 2],
	[1, 5],
	[2, 3],
	[2, 6],
	[3, 7],
	[4, 5],
	[4, 7],
	[5, 6],
	[6, 7]
];
const HEX_FACES = [
	[
		0,
		1,
		2,
		3
	],
	[
		4,
		5,
		6,
		7
	],
	[
		0,
		1,
		5,
		4
	],
	[
		3,
		2,
		6,
		7
	],
	[
		0,
		3,
		7,
		4
	],
	[
		1,
		2,
		6,
		5
	]
];
const edgeOf = (a, b) => HEX20_EDGES.findIndex(([p, q]) => p === a && q === b || p === b && q === a);
(() => {
	const lat = /* @__PURE__ */ new Map();
	const at = (p) => p.join(",");
	HEX_CORNERS$1.forEach((c, i) => lat.set(at(c.map((x) => 2 * x)), i));
	HEX20_EDGES.forEach(([a, b], i) => lat.set(at(HEX_CORNERS$1[a].map((x, k) => x + HEX_CORNERS$1[b][k])), 8 + i));
	HEX_FACES.forEach((f, i) => lat.set(at([
		0,
		1,
		2
	].map((k) => f.reduce((s, c) => s + HEX_CORNERS$1[c][k], 0) / 2)), 20 + i));
	lat.set("1,1,1", 26);
	const tpl = [];
	for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c = 0; c < 2; c++) {
		const sub = HEX_CORNERS$1.map(([x, y, z]) => lat.get(at([
			a + x,
			b + y,
			c + z
		])));
		for (const q of HEX6) tpl.push(sub[q]);
	}
	return tpl;
})();
HEX_FACES.map((f) => {
	const w = f.map((c) => [c, -.25]);
	for (let i = 0; i < 4; i++) w.push([8 + edgeOf(f[i], f[(i + 1) % 4]), .5]);
	return w;
});
[...Array.from({ length: 8 }, (_, i) => [i, -.25]), ...Array.from({ length: 12 }, (_, i) => [8 + i, .25])];
// src/sim/calculix-result.ts
/** Lê um `.frd` ASCII: coordenadas dos nós e blocos de resultados nodais. */
function parseFrd(text) {
	const lines = text.split(/\r?\n/);
	const nodes = /* @__PURE__ */ new Map();
	const blocks = [];
	const vals = (l, n) => Array.from({ length: n }, (_, k) => Number(l.slice(13 + 12 * k, 25 + 12 * k)));
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		if (l.startsWith("    2C")) for (i++; i < lines.length && !lines[i].startsWith(" -3"); i++) {
			const r = lines[i];
			if (r.startsWith(" -1")) {
				const v = vals(r, 3);
				nodes.set(Number(r.slice(3, 13)), [
					v[0],
					v[1],
					v[2]
				]);
			}
		}
		else if (l.startsWith("  100C")) {
			const value = Number(l.slice(12, 24));
			let j = i + 1;
			const name = lines[j].trim().split(/\s+/)[1];
			const comps = [];
			for (j++; lines[j]?.startsWith(" -5"); j++) comps.push(lines[j].trim().split(/\s+/)[1]);
			const nv = comps.filter((x) => x !== "ALL").length;
			const data = /* @__PURE__ */ new Map();
			for (; j < lines.length && !lines[j].startsWith(" -3"); j++) {
				const r = lines[j];
				if (r.startsWith(" -1")) data.set(Number(r.slice(3, 13)), vals(r, nv));
			}
			blocks.push({
				name,
				value,
				components: comps.filter((x) => x !== "ALL"),
				data
			});
			i = j;
		}
	}
	return {
		nodes,
		blocks
	};
}
/**
* Valores próprios do `.dat`: frequências (Hz) ou fatores de encurvadura; reações totais de cada
* conjunto no último tempo e, nas análises incrementais, a soma das reações em cada tempo.
*/
function parseDat(text) {
	const lines = text.split(/\r?\n/);
	const frequencies = [], buckling = [];
	const sets = /* @__PURE__ */ new Map();
	const nodeForces = {};
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		if (/E I G E N V A L U E\s+O U T P U T/.test(l)) for (let j = i + 1; j < lines.length; j++) {
			const v = lines[j].trim().split(/\s+/).map(Number);
			if (v.length >= 4 && Number.isInteger(v[0]) && v.every((x) => Number.isFinite(x))) frequencies.push(v[3]);
			else if (frequencies.length && lines[j].trim() === "") break;
		}
		else if (/B U C K L I N G\s+F A C T O R\s+O U T P U T/.test(l)) for (let j = i + 1; j < lines.length; j++) {
			const v = lines[j].trim().split(/\s+/).map(Number);
			if (v.length === 2 && Number.isInteger(v[0]) && Number.isFinite(v[1])) buckling.push(v[1]);
			else if (buckling.length && lines[j].trim() === "") break;
		}
		else if (/^\s*forces \(fx,fy,fz\) for set/.test(l)) {
			const m = /for set (\S+) and time\s+(\S+)/.exec(l);
			if (!m) continue;
			const set = m[1].toUpperCase(), t = Number(m[2]), nf = /* @__PURE__ */ new Map();
			for (let j = i + 1; j < lines.length; j++) {
				const v = lines[j].trim().split(/\s+/).map(Number);
				if (v.length === 4 && Number.isInteger(v[0]) && v.every(Number.isFinite)) nf.set(v[0], [
					v[1],
					v[2],
					v[3]
				]);
				else if (nf.size || lines[j].trim() !== "" && j > i + 2) break;
			}
			if (!(nodeForces[set]?.time > t)) nodeForces[set] = {
				time: t,
				f: nf
			};
		} else if (/total force/.test(l)) {
			const v = lines[i + 2]?.trim().split(/\s+/).map(Number);
			if (!v || v.length < 3 || !v.every(Number.isFinite)) continue;
			const m = /for set (\S+) and time\s+(\S+)/.exec(l);
			const set = (m?.[1] ?? `#${sets.size}`).toUpperCase(), t = Number(m?.[2] ?? 1);
			if (!sets.has(set)) sets.set(set, /* @__PURE__ */ new Map());
			sets.get(set).set(t, [
				v[0],
				v[1],
				v[2]
			]);
		}
	}
	const times = [...new Set([...sets.values()].flatMap((x) => [...x.keys()]))].sort((a, b) => a - b);
	const perDof = [
		"N_RX",
		"N_RY",
		"N_RZ"
	].map((n) => sets.get(n));
	const reactionHistory = times.map((time) => {
		const f = [
			0,
			0,
			0
		];
		if (perDof.some(Boolean)) perDof.forEach((st, k) => {
			f[k] = st?.get(time)?.[k] ?? 0;
		});
		else for (const st of sets.values()) {
			const v = st.get(time);
			if (v) for (let k = 0; k < 3; k++) f[k] += v[k];
		}
		return {
			time,
			f
		};
	});
	const setTotals = {};
	for (const [name, st] of sets) {
		const last = [...st.keys()].sort((a, b) => a - b).at(-1);
		if (last !== void 0) setTotals[name] = st.get(last);
	}
	return {
		frequencies,
		buckling,
		reactions: reactionHistory.length ? [reactionHistory.at(-1).f] : [],
		reactionHistory,
		setTotals,
		nodeForces: Object.fromEntries(Object.entries(nodeForces).map(([k, v]) => [k, v.f]))
	};
}
/** Deslocamentos da dinâmica guardados no volume: até este número de valores (nós × 3 × instantes). */
const VOLUME_DISP_BUDGET = 6e6;
/**
* Nós da malha de volume: os da superfície (pela ordem de `order`) e depois os restantes nós dos sólidos.
* Sem volume (casca, ou elementos que não são tetraedros/hexaedros) devolve undefined.
*/
function volumeNodes(m, bodies, index, order) {
	try {
		const blocks = solidBlocks(m, bodies);
		if (!blocks.length || blocks.some((b) => !VOLUME_NPE[b.type])) return void 0;
		const vorder = order.slice(), vindex = new Map(index);
		for (const b of blocks) for (const t of b.conn) if (!vindex.has(t)) {
			vindex.set(t, vorder.length);
			vorder.push(t);
		}
		return {
			vorder,
			vindex
		};
	} catch {
		return;
	}
}
/**
* Superfície exterior da malha de volume: faces dos elementos (pelos cantos) que só pertencem a um
* elemento, em triângulos com a normal para fora; `index` dá a posição de cada nó em `positions`.
* `edges`: arestas das faces exteriores (pares de índices), sem as diagonais dos quadriláteros.
*/
function exteriorSurface(m, bodies, shell = false) {
	if (shell) return shellSurface(m);
	const blocks = solidBlocks(m, bodies);
	let total = 0;
	for (const b of blocks) total += b.conn.length / NODES_PER[b.type] * SOLIDS[b.type].faces.length;
	let size = 1;
	while (size < 2 * total) size <<= 1;
	const mask = size - 1, table = new Int32Array(size).fill(-1);
	const key = new Float64Array(4 * total), corner = new Float64Array(4 * total);
	const arity = new Uint8Array(total), count = new Uint32Array(total), owner = new Int32Array(total);
	const s = [
		0,
		0,
		0,
		0
	];
	let nf = 0, el = 0;
	for (const b of blocks) {
		const per = NODES_PER[b.type], fs = SOLIDS[b.type].faces, conn = b.conn;
		for (let o = 0; o < conn.length; o += per, el++) for (const f of fs) {
			const n = f.length;
			for (let i = 0; i < n; i++) s[i] = conn[o + f[i]];
			for (let i = 1; i < n; i++) {
				const v = s[i];
				let j = i - 1;
				while (j >= 0 && s[j] > v) {
					s[j + 1] = s[j];
					j--;
				}
				s[j + 1] = v;
			}
			const d = n === 4 ? s[3] : -1;
			let h = (Math.imul(s[0], 2654435761) ^ Math.imul(s[1], 2246822519) ^ Math.imul(s[2], 3266489917) ^ Math.imul(d, 668265263)) & mask;
			for (;;) {
				const t = table[h];
				if (t < 0) {
					table[h] = nf;
					arity[nf] = n;
					owner[nf] = el;
					count[nf] = 1;
					const q = 4 * nf;
					key[q] = s[0];
					key[q + 1] = s[1];
					key[q + 2] = s[2];
					key[q + 3] = d;
					for (let i = 0; i < n; i++) corner[q + i] = conn[o + f[i]];
					nf++;
					break;
				}
				const q = 4 * t;
				if (arity[t] === n && key[q] === s[0] && key[q + 1] === s[1] && key[q + 2] === s[2] && key[q + 3] === d) {
					count[t]++;
					break;
				}
				h = h + 1 & mask;
			}
		}
	}
	const index = /* @__PURE__ */ new Map();
	const positions = [], triangles = [], edges = [];
	const faces = [];
	const seen = /* @__PURE__ */ new Set();
	const N = maxKey(m.nodes) + 1;
	const id = (t) => {
		let i = index.get(t);
		if (i === void 0) {
			i = index.size;
			index.set(t, i);
			const x = m.nodes.get(t);
			positions.push(x[0], x[1], x[2]);
		}
		return i;
	};
	for (let t = 0; t < nf; t++) {
		if (count[t] !== 1) continue;
		const q = 4 * t, n = arity[t];
		const c = n === 3 ? [
			corner[q],
			corner[q + 1],
			corner[q + 2]
		] : [
			corner[q],
			corner[q + 1],
			corner[q + 2],
			corner[q + 3]
		];
		faces.push({
			corners: c,
			element: owner[t]
		});
		if (n === 3) triangles.push(id(c[0]), id(c[2]), id(c[1]));
		else triangles.push(id(c[0]), id(c[3]), id(c[2]), id(c[0]), id(c[2]), id(c[1]));
		for (let i = 0; i < n; i++) {
			const a = c[i], b = c[(i + 1) % n], k = a < b ? a * N + b : b * N + a;
			if (!seen.has(k)) {
				seen.add(k);
				edges.push(id(a), id(b));
			}
		}
	}
	return {
		positions,
		triangles,
		index,
		edges,
		faces
	};
}
/**
* Superfície da malha de casca: os próprios triângulos (o tri6 em 4 sub-triângulos pelos nós
* intermédios, para a cor seguir os valores nodais); arestas só pelos cantos.
*/
function shellSurface(m) {
	const index = /* @__PURE__ */ new Map();
	const positions = [], triangles = [], edges = [];
	const faces = [];
	const seen = /* @__PURE__ */ new Set();
	const id = (t) => {
		if (!index.has(t)) {
			index.set(t, index.size);
			positions.push(...m.nodes.get(t));
		}
		return index.get(t);
	};
	let el = 0;
	for (const e of elementsOf(shellBlocks(m))) {
		const n = e.nodes, corners = n.slice(0, 3);
		faces.push({
			corners,
			element: el++
		});
		const tris = n.length === 6 ? [
			[
				n[0],
				n[3],
				n[5]
			],
			[
				n[3],
				n[1],
				n[4]
			],
			[
				n[5],
				n[4],
				n[2]
			],
			[
				n[3],
				n[4],
				n[5]
			]
		] : [corners];
		for (const tri of tris) for (const t of tri) triangles.push(id(t));
		corners.forEach((a, i) => {
			const b = corners[(i + 1) % 3], key = a < b ? `${a},${b}` : `${b},${a}`;
			if (!seen.has(key)) {
				seen.add(key);
				edges.push(id(a), id(b));
			}
		});
	}
	return {
		positions,
		triangles,
		index,
		edges,
		faces
	};
}
/** Maior etiqueta de nó (ciclo: o spread de um Map grande rebenta a pilha). */
function maxKey(m) {
	let k = -Infinity;
	for (const x of m.keys()) if (x > k) k = x;
	return k;
}
/**
* Casca: o CalculiX expande cada S3/S6 num sólido de 3 camadas de nós (base, meio, topo) e o `.frd` só
* tem os nós expandidos (numeração nova). Volta aos nós da malha pelas coordenadas: o nó do meio está na
* posição original; a base e o topo são os nós expandidos à volta dele, simétricos em relação ao meio.
* Deslocamentos e outros vetores: o do meio. Tensores (6 componentes): o da face (base ou topo) com
* maior von Mises, onde a flexão é máxima.
*/
function shellFrdBlocks(m, frd, plies = 0, c) {
	const used = /* @__PURE__ */ new Set();
	for (const e of elementsOf(shellBlocks(m))) for (const t of e.nodes) used.add(t);
	if (plies > 1) return compositeFrdBlocks(m, frd, used, plies, c);
	const nk = maxKey(m.nodes);
	const pts = [...frd.nodes.values()];
	if (!pts.length) throw new Error("Resultado de casca sem nós no .frd");
	const lo = [
		Infinity,
		Infinity,
		Infinity
	], hi = [
		-Infinity,
		-Infinity,
		-Infinity
	];
	for (const p of pts) for (let k = 0; k < 3; k++) {
		if (p[k] < lo[k]) lo[k] = p[k];
		if (p[k] > hi[k]) hi[k] = p[k];
	}
	const diag = Math.hypot(...hi.map((x, k) => x - lo[k])) || 1;
	const h = .001 * diag, tol = 1e-4 * diag;
	const cell = (p) => p.map((x) => Math.floor(x / h));
	const grid = /* @__PURE__ */ new Map();
	for (const [id, p] of frd.nodes) {
		const k = cell(p).join(",");
		const g = grid.get(k);
		if (g) g.push(id);
		else grid.set(k, [id]);
	}
	const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
	const nearest = (p) => {
		const [i, j, k] = cell(p);
		let best = -1, bd = tol;
		for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) for (const id of grid.get(`${i + a},${j + b},${k + c}`) ?? []) {
			const d = dist(p, frd.nodes.get(id));
			if (d <= bd) {
				bd = d;
				best = id;
			}
		}
		return best;
	};
	const map = /* @__PURE__ */ new Map();
	for (const t of used) {
		const p = m.nodes.get(t), mid = nearest(p);
		if (mid < 0) {
			const id0 = nk + 3 * (t - 1), pa = frd.nodes.get(id0 + 1), pb = frd.nodes.get(id0 + 3);
			if (!pa || !pb || dist(pa.map((x, k) => (x + pb[k]) / 2), p) >= tol) throw new Error(`Resultado de casca: o nó ${t} da malha não aparece no .frd`);
			map.set(t, {
				mid,
				faces: [id0 + 1, id0 + 3]
			});
			continue;
		}
		let faces = [];
		const near = [
			-3,
			-2,
			-1,
			1,
			2,
			3
		].map((o) => mid + o).filter((id) => {
			const q = frd.nodes.get(id);
			return q && dist(q, p) >= tol;
		});
		for (let a = 0; a < near.length && !faces.length; a++) for (let b = a + 1; b < near.length; b++) {
			const pa = frd.nodes.get(near[a]), pb = frd.nodes.get(near[b]);
			if (dist(pa.map((x, k) => (x + pb[k]) / 2), p) < tol) {
				faces = [near[a], near[b]];
				break;
			}
		}
		map.set(t, {
			mid,
			faces
		});
	}
	const vm = (v) => Math.sqrt(.5 * ((v[0] - v[1]) ** 2 + (v[1] - v[2]) ** 2 + (v[2] - v[0]) ** 2) + 3 * (v[3] ** 2 + v[4] ** 2 + v[5] ** 2));
	return frd.blocks.map((b) => {
		const data = /* @__PURE__ */ new Map();
		for (const [t, { mid, faces }] of map) {
			const fv = faces.map((f) => b.data.get(f)).filter((v) => !!v);
			const v = b.components.length >= 6 && fv.length ? fv.reduce((x, y) => vm(y) > vm(x) ? y : x) : b.data.get(mid) ?? (fv.length ? fv[0].map((_, k) => fv.reduce((s, y) => s + y[k], 0) / fv.length) : void 0);
			if (v) data.set(t, v);
		}
		return {
			...b,
			data
		};
	});
}
const vonMises = (v) => Math.sqrt(.5 * ((v[0] - v[1]) ** 2 + (v[1] - v[2]) ** 2 + (v[2] - v[0]) ** 2) + 3 * (v[3] ** 2 + v[4] ** 2 + v[5] ** 2));
/**
* Laminado (`*SHELL SECTION, COMPOSITE` com `OUTPUT=2D`): os vetores vêm nos nós da malha; os tensores
* nos nós expandidos, numerados a seguir ao maior nó da malha (nk) em blocos de 3 + 3n por nó (n camadas):
* o nó t ocupa nk + B(t − 1) + 1 … nk + Bt, com 3 níveis por camada (base, meio, topo). Os nós de canto
* escrevem os últimos 3n do bloco; os intermédios só a base e o topo de cada camada. Fica o nível com
* maior von Mises; com o caso (`c`) e camadas com extensões de rotura, junta-se a cada bloco de tensões
* um bloco `FI` com o índice de rotura por camada (extensão máxima, ISO 12215-5 C.6) — o pior nível em
* todas as secções que tocam o nó, com a região (−1 = base), a camada (1…) e o modo.
*/
function compositeFrdBlocks(m, frd, used, plies, c) {
	const nk = maxKey(m.nodes), B = 3 + 3 * plies;
	const regions = c?.shell?.regions?.filter((r) => r.plies.length) ?? [];
	const sections = [c?.shell?.plies ?? [], ...regions.map((r) => r.plies)].map((ps) => {
		const split = ps.length ? splitPlies(ps, plies) : [];
		return split.length === plies ? split.map((s) => ({
			...s,
			dirs: plyDirections(c.shell.axis ?? [
				1,
				0,
				0
			], s.ply.theta)
		})) : null;
	});
	const touch = /* @__PURE__ */ new Map();
	if (c && sections.some((s) => s?.some((x) => x.ply.strains))) for (const blk of shellBlocks(m)) {
		const r = regions.findIndex((g) => g.faces.includes(blk.entity));
		for (const e of elementsOf([blk])) for (const t of e.nodes) {
			const set = touch.get(t) ?? /* @__PURE__ */ new Set();
			set.add(r + 1);
			touch.set(t, set);
		}
	}
	const failure = (b) => {
		const data = /* @__PURE__ */ new Map();
		for (const [t, secs] of touch) for (const sec of secs) {
			const split = sections[sec];
			if (!split) continue;
			for (let off = 4; off <= B; off++) {
				const v = b.data.get(nk + B * (t - 1) + off), k = Math.floor((off - 4) / 3);
				const f = v && plyStressFailure(split[k].ply, v, split[k].dirs);
				if (f && f.index > (data.get(t)?.[0] ?? -1)) data.set(t, [
					f.index,
					sec - 1,
					split[k].of + 1,
					FAILURE_MODES.indexOf(f.mode)
				]);
			}
		}
		return data.size ? {
			...b,
			name: "FI",
			components: [
				"FI",
				"REG",
				"PLY",
				"MODE"
			],
			data
		} : null;
	};
	return frd.blocks.flatMap((b) => {
		const fi = touch.size && b.components.length >= 6 ? failure(b) : null;
		const data = /* @__PURE__ */ new Map();
		for (const t of used) {
			if (b.components.length < 6) {
				let v = b.data.get(t);
				if (!v) {
					const xs = [];
					for (let id = nk + B * (t - 1) + 1; id <= nk + B * t; id++) {
						const x = b.data.get(id);
						if (x) xs.push(x);
					}
					if (xs.length) v = xs[0].map((_, k) => xs.reduce((s, x) => s + x[k], 0) / xs.length);
				}
				if (!v) throw new Error(`Resultado de laminado: o nó ${t} da malha não aparece no .frd`);
				data.set(t, v);
				continue;
			}
			let best;
			for (let id = nk + B * (t - 1) + 1; id <= nk + B * t; id++) {
				const v = b.data.get(id);
				if (v && (!best || vonMises(v) > vonMises(best))) best = v;
			}
			if (best) data.set(t, best);
		}
		return fi ? [{
			...b,
			data
		}, fi] : [{
			...b,
			data
		}];
	});
}
/** Junta a malha e os resultados num formato leve para o visualizador e para o relatório. */
function femResult(c, m, frd, dat, supportLoad = [
	0,
	0,
	0
], stepSupport) {
	const d = parseDat(dat);
	const applied = (t, k) => {
		if (c.dynamic) return supportLoad[k] * amplitudeAt(c, t);
		if (!stepSupport) return supportLoad[k] * t;
		const j = Math.min(stepSupport.length - 1, Math.max(0, Math.ceil(t - 1e-9) - 1)), prev = j ? stepSupport[j - 1][k] : 0;
		return prev + (stepSupport[j][k] - prev) * (t - j);
	};
	for (const h of d.reactionHistory) for (let k = 0; k < 3; k++) h.f[k] -= applied(h.time, k);
	if (d.reactionHistory.length) d.reactions = [d.reactionHistory.at(-1).f];
	const parsed = parseFrd(frd);
	return femResultFrom(c, m, c.shell ? shellFrdBlocks(m, parsed, shellLayerCount(c), c) : parsed.blocks, d);
}
function femResultFrom(c, m, blocks, d) {
	const r = { blocks };
	const { positions, triangles, index } = exteriorSurface(m, c.bodies, !!c.shell);
	const order = [...index.keys()];
	const vol = !c.shell && (c.analysis === "static" || c.analysis === "thermal" || c.analysis === "dynamic") ? volumeNodes(m, c.bodies, index, order) : void 0;
	const vorder = vol?.vorder ?? order;
	const full = /* @__PURE__ */ new WeakMap();
	const surf = (all) => {
		if (all.length === order.length) return all;
		const s = all.slice(0, order.length);
		full.set(s, all);
		return s;
	};
	const surfVec = (all) => {
		if (all.length === 3 * order.length) return all;
		const s = all.slice(0, 3 * order.length);
		full.set(s, all);
		return s;
	};
	const field = (b, f) => surf(vorder.map((t) => {
		const v = b?.data.get(t);
		return v ? f(v) : 0;
	}));
	const fields = [];
	const displacements = [];
	const allDisp = r.blocks.filter((b) => b.name === "DISP");
	const disp = c.analysis === "static" || c.analysis === "dynamic" ? allDisp.slice(-1) : allDisp;
	const lastOf = (name) => r.blocks.filter((b) => b.name === name).at(-1);
	const summary = [];
	const metrics = [];
	const max = (a) => a.reduce((x, y) => Math.max(x, y), 0);
	const vmOf = (v) => Math.sqrt(.5 * ((v[0] - v[1]) ** 2 + (v[1] - v[2]) ** 2 + (v[2] - v[0]) ** 2) + 3 * (v[3] ** 2 + v[4] ** 2 + v[5] ** 2));
	const parts = c.shell ? [{
		name: "",
		material: c.material,
		blocks: shellBlocks(m)
	}] : c.bodies?.length ? c.bodies.map((b) => ({
		name: b.name,
		material: b.material,
		blocks: solidBlocks(m, [b])
	})) : [{
		name: "",
		material: c.material,
		blocks: solidBlocks(m)
	}];
	const safetyField = (vm) => {
		const yieldAt = /* @__PURE__ */ new Map();
		for (const p of parts) {
			if (!p.material.yield) continue;
			for (const e of elementsOf(p.blocks)) for (const n of e.nodes) yieldAt.set(n, Math.min(yieldAt.get(n) ?? Infinity, p.material.yield));
		}
		if (!yieldAt.size) return;
		const all = full.get(vm) ?? vm, ids = all.length === vorder.length ? vorder : order;
		const values = surf(ids.map((t, i) => {
			const y = yieldAt.get(t);
			return y === void 0 || all[i] <= 0 ? 10 : Math.min(10, y / all[i]);
		}));
		fields.push({
			name: "Fator de segurança (cedência)",
			unit: "",
			values,
			reverse: true
		});
	};
	const fatigueFields = (s) => {
		const o = c.fatigue;
		const inf = o.infiniteLife ?? 1e9;
		const models = /* @__PURE__ */ new Map();
		const skipped = [];
		for (const p of parts) {
			const label = p.name || p.material.name;
			if (!p.material.fatigue) {
				skipped.push(`${label}: sem dados de fadiga (${p.material.name})`);
				continue;
			}
			const errs = fatigueOptionErrors(o, p.material);
			if (errs.length) {
				skipped.push(`${label}: ${errs.join("; ")}`);
				continue;
			}
			const fm = fatigueModel(p.material, o);
			for (const e of elementsOf(p.blocks)) for (const n of e.nodes) {
				const l = models.get(n);
				if (!l) models.set(n, [fm]);
				else if (!l.includes(fm)) l.push(fm);
			}
		}
		if (!models.size) {
			summary.push(["Fadiga", `não calculada — ${skipped.join(" · ") || "sem corpos"}`]);
			return;
		}
		const at = vorder.map((t) => {
			const ls = models.get(t), v = s.data.get(t);
			if (!ls || !v) return {
				life: inf,
				damage: 0,
				fs: 10
			};
			return ls.map((l) => nodeFatigue(v, l, o)).reduce((a, b) => ({
				life: Math.min(a.life, b.life),
				damage: Math.max(a.damage, b.damage),
				fs: Math.min(a.fs, b.fs)
			}));
		});
		const life = at.map((x) => x.life), damage = at.map((x) => x.damage), fs = at.map((x) => x.fs);
		fields.push({
			name: "Vida à fadiga (log₁₀ ciclos)",
			unit: "",
			values: surf(life.map((x) => Math.log10(x))),
			reverse: true
		});
		fields.push({
			name: "Dano de fadiga (Miner)",
			unit: "",
			values: surf(damage)
		});
		fields.push({
			name: "FS à fadiga",
			unit: "",
			values: surf(fs),
			reverse: true
		});
		const lmin = life.reduce((a, b) => Math.min(a, b), inf), dmax = max(damage), fmin = fs.reduce((a, b) => Math.min(a, b), 10);
		summary.push(["Vida mínima à fadiga", lmin >= inf ? `infinita (≥ ${inf.toExponential(0)} ciclos)` : `${lmin.toExponential(2)} ciclos`]);
		summary.push(["Dano máximo (Miner)", `${dmax.toFixed(3)} (${o.cycles.toExponential(1)} ciclos)`]);
		summary.push(["FS mínimo à fadiga", fmin >= 10 ? `≥ 10` : fmin.toFixed(2)]);
		if (skipped.length) summary.push(["Fadiga: corpos não avaliados", skipped.join(" · ")]);
		metrics.push({
			key: "fatigue-life",
			label: "Vida mínima à fadiga",
			unit: "ciclos",
			value: lmin
		});
		metrics.push({
			key: "fatigue-damage",
			label: "Dano máximo (Miner)",
			unit: "",
			value: dmax
		});
		metrics.push({
			key: "fatigue-fs",
			label: "FS mínimo à fadiga",
			unit: "",
			value: fmin
		});
	};
	const stressSummary = (sb, label, withSafety) => {
		const per = parts.map((p) => {
			const nodes = /* @__PURE__ */ new Set();
			for (const e of elementsOf(p.blocks)) for (const n of e.nodes) nodes.add(n);
			let vm = 0;
			for (const b of sb) for (const t of nodes) {
				const v = b.data.get(t);
				if (v) vm = Math.max(vm, b.name === "VMIS" ? v[0] : vmOf(v));
			}
			return {
				...p,
				vm,
				fs: p.material.yield && vm > 0 ? p.material.yield / vm : void 0
			};
		});
		const why = (p) => p.material.yield ? "não aplicável: sem tensões no corpo" : `sem tensão de cedência (${p.material.name})`;
		const vmax = max(per.map((p) => p.vm));
		summary.push([label, `${vmax.toFixed(2)} MPa`]);
		metrics.push({
			key: "vmmax",
			label,
			unit: "MPa",
			value: vmax
		});
		if (!withSafety) return;
		const gov = per.filter((p) => p.fs !== void 0).reduce((a, p) => !a || p.fs < a.fs ? p : a, void 0);
		if (!gov) {
			if (per.some((p) => p.material.yield)) summary.push(["Fator de segurança mín. (cedência)", "não aplicável: tensões nulas (verifique cargas e apoios)"]);
			return;
		}
		const multi = per.length > 1;
		summary.push(["Fator de segurança mín. (cedência)", `${gov.fs.toFixed(2)}${multi ? ` — ${gov.name} (${gov.material.name})` : ""}`]);
		metrics.push({
			key: "fsmin",
			label: "Fator de segurança mín. (cedência)",
			unit: "",
			value: gov.fs
		});
		if (multi) for (const p of per) summary.push([`Fator de segurança — ${p.name}`, p.fs === void 0 ? why(p) : `${p.fs.toFixed(2)} (σ von Mises máx. ${p.vm.toFixed(2)} MPa; cedência ${p.material.yield} MPa, ${p.material.name})`]);
	};
	const sameT = (a, b) => Math.abs(a - b) <= 1e-5 * Math.max(Math.abs(a), Math.abs(b), 1e-30);
	const atTime = (name, t) => r.blocks.find((b) => b.name === name && sameT(b.value, t));
	let timeHistory;
	let steps;
	const creep = c.analysis === "static" ? c.nonlinear?.creep : void 0;
	const plasticOut = () => {
		const pe = lastOf("PE");
		if (!pe) return;
		const peeq = field(pe, (v) => v[0]);
		const name = creep ? c.nonlinear?.plasticity ? "Deformação inelástica equiv. (fluência + plástica)" : "Deformação de fluência equivalente" : "Deformação plástica equivalente";
		const short = creep ? c.nonlinear?.plasticity ? "Deformação inelástica equiv. máx." : "Deformação de fluência equiv. máx." : "Deformação plástica equiv. máx.";
		fields.push({
			name,
			unit: "—",
			values: peeq
		});
		summary.push([short, `${(100 * max(peeq)).toFixed(3)} %`]);
		metrics.push({
			key: creep ? "ceeq" : "peeq",
			label: short,
			unit: "",
			value: max(peeq)
		});
		if (!creep && max(peeq) > 0) summary.push(["Zona plastificada", "sim — ver o campo da deformação plástica"]);
	};
	if (c.analysis === "dynamic") {
		const plastic = !!c.nonlinear?.plasticity;
		const frames = allDisp.filter((b) => b.data.size);
		const times = frames.map((b) => b.value);
		const umaxT = frames.map((b) => [...b.data.values()].reduce((mx, v) => Math.max(mx, Math.hypot(v[0], v[1], v[2])), 0));
		const peak = umaxT.reduce((k, v, i) => v > umaxT[k] ? i : k, 0);
		const env = vorder.map(() => 0), vmEnv = vorder.map(() => 0);
		let hasS = false;
		for (const b of frames) {
			vorder.forEach((t, i) => {
				const v = b.data.get(t);
				if (v) env[i] = Math.max(env[i], Math.hypot(v[0], v[1], v[2]));
			});
			const sB = atTime("STRESS", b.value) ?? atTime("VMIS", b.value);
			if (sB) {
				hasS = true;
				vorder.forEach((t, i) => {
					const v = sB.data.get(t);
					if (v) vmEnv[i] = Math.max(vmEnv[i], sB.name === "VMIS" ? v[0] : vmOf(v));
				});
			}
		}
		fields.push({
			name: "Deslocamento máx. no tempo",
			unit: "mm",
			values: surf(env)
		});
		if (hasS) {
			const vmS = surf(vmEnv);
			fields.push({
				name: "Tensão de von Mises máx. no tempo",
				unit: "MPa",
				values: vmS
			});
			if (!plastic) safetyField(vmS);
		}
		const pick = [.../* @__PURE__ */ new Set([...Array.from({ length: Math.min(24, frames.length) }, (_, i) => Math.round(i * (frames.length - 1) / Math.max(1, Math.min(24, frames.length) - 1))), peak])].sort((a, b) => a - b);
		const dIds = vorder.length * 3 * pick.length <= VOLUME_DISP_BUDGET ? vorder : order;
		for (const i of pick) displacements.push({
			label: `t = ${(times[i] * 1e3).toPrecision(4)} ms${i === peak ? " (pico)" : ""}`,
			values: surfVec(dIds.flatMap((t) => frames[i].data.get(t)?.slice(0, 3) ?? [
				0,
				0,
				0
			]))
		});
		timeHistory = {
			times,
			series: [{
				key: "umax",
				label: "Deslocamento máx.",
				unit: "mm",
				values: umaxT
			}]
		};
		summary.push(["Deslocamento máx. (pico)", `${umaxT[peak]?.toFixed(4) ?? "—"} mm em t = ${((times[peak] ?? 0) * 1e3).toPrecision(4)} ms`]);
		metrics.push({
			key: "umax",
			label: "Deslocamento máx. (pico)",
			unit: "mm",
			value: umaxT[peak] ?? NaN
		}, {
			key: "tpeak",
			label: "Instante do pico",
			unit: "s",
			value: times[peak] ?? NaN
		});
		if (hasS) stressSummary(frames.map((b) => atTime("STRESS", b.value) ?? atTime("VMIS", b.value)).filter((b) => !!b), "Tensão de von Mises máx. no tempo", !plastic);
		plasticOut();
		summary.push(["Instantes guardados", `${frames.length} (até ${((times.at(-1) ?? 0) * 1e3).toPrecision(4)} ms)`]);
	} else if (c.analysis === "thermal") {
		const T = field(r.blocks.find((b) => b.name === "NDTEMP"), (v) => v[0]);
		fields.push({
			name: "Temperatura",
			unit: "°C",
			values: T
		});
		const lo = T.reduce((a, b) => Math.min(a, b), Infinity), hi = T.reduce((a, b) => Math.max(a, b), -Infinity);
		summary.push(["Temperatura mín.", `${lo.toFixed(2)} °C`], ["Temperatura máx.", `${hi.toFixed(2)} °C`]);
		metrics.push({
			key: "tmin",
			label: "Temperatura mín.",
			unit: "°C",
			value: lo
		}, {
			key: "tmax",
			label: "Temperatura máx.",
			unit: "°C",
			value: hi
		});
	} else {
		disp.forEach((b, k) => {
			const vals = surfVec(vorder.flatMap((t) => b.data.get(t)?.slice(0, 3) ?? [
				0,
				0,
				0
			]));
			const label = c.analysis === "modal" ? `Modo ${k + 1}${d.frequencies[k] !== void 0 ? ` — ${d.frequencies[k].toFixed(2)} Hz` : ""}` : c.analysis === "buckling" ? `Modo ${k + 1}${d.buckling[k] !== void 0 ? ` — fator ${d.buckling[k].toFixed(3)}` : ""}` : "Deformada";
			displacements.push({
				label,
				values: vals
			});
		});
		if (c.analysis === "static" && disp[0]) {
			const U = field(disp[0], (v) => Math.hypot(v[0], v[1], v[2]));
			fields.push({
				name: "Deslocamento",
				unit: "mm",
				values: U
			});
			const s = lastOf("STRESS"), sv = lastOf("VMIS");
			if (s || sv) {
				const vm = sv ? field(sv, (v) => v[0]) : field(s, (v) => Math.sqrt(.5 * ((v[0] - v[1]) ** 2 + (v[1] - v[2]) ** 2 + (v[2] - v[0]) ** 2) + 3 * (v[3] ** 2 + v[4] ** 2 + v[5] ** 2)));
				fields.push({
					name: "Tensão de von Mises",
					unit: "MPa",
					values: vm
				});
				if (s && s.components.length >= 6) [
					"σxx",
					"σyy",
					"σzz",
					"τxy",
					"τyz",
					"τxz"
				].forEach((n, i) => fields.push({
					name: `Tensão ${n}`,
					unit: "MPa",
					values: field(s, (v) => v[i])
				}));
				if (!c.nonlinear?.plasticity) safetyField(vm);
				if (c.fatigue && s && s.components.length >= 6 && !c.nonlinear?.plasticity) fatigueFields(s);
				stressSummary([sv ?? s], "Tensão de von Mises máx.", !c.nonlinear?.plasticity);
			}
			const fb = lastOf("FI");
			if (fb) {
				const fi = field(fb, (v) => v[0]);
				fields.push({
					name: "Índice de rotura (extensão máx., ISO 12215-5 C.6)",
					unit: "",
					values: fi
				});
				let worst;
				for (const v of fb.data.values()) if (!worst || v[0] > worst[0]) worst = v;
				if (worst) {
					const where = `camada ${worst[2]}${worst[1] >= 0 ? ` da região ${worst[1] + 1}` : ""}, ${FAILURE_MODES[worst[3]] ?? "?"}`;
					summary.push(["Índice de rotura máx. (extensão máx.)", `${worst[0].toFixed(3)} — ${where}${worst[0] >= 1 ? " — ROTURA" : ""}`]);
					metrics.push({
						key: "fimax",
						label: "Índice de rotura máx.",
						unit: "",
						value: worst[0]
					});
				}
			}
			plasticOut();
			const db = lastOf("DANO");
			if (db) {
				const d = field(db, (v) => v[0]);
				fields.push({
					name: "Dano (início de rotura)",
					unit: "",
					values: d
				});
				const dm = max(d);
				summary.push(["Dano máx.", `${dm.toFixed(3)}${dm >= 1 ? " — início de rotura" : ""}`]);
				metrics.push({
					key: "dmg",
					label: "Dano máx.",
					unit: "",
					value: dm
				});
			}
			summary.unshift(["Deslocamento máx.", `${max(U).toFixed(4)} mm`]);
			metrics.unshift({
				key: "umax",
				label: "Deslocamento máx.",
				unit: "mm",
				value: max(U)
			});
		}
		if (c.analysis === "static" && (c.steps?.length ?? 0) > 1) {
			steps = [];
			c.steps.forEach((name, k) => {
				const b = allDisp.filter((x) => sameT(x.value, k + 1)).at(-1);
				if (!b) {
					summary.push([`Passo ${k + 1}: ${name}`, "não calculado — a corrida parou antes deste passo"]);
					return;
				}
				const u = max(field(b, (v) => Math.hypot(v[0], v[1], v[2])));
				const sB = [...r.blocks].reverse().find((x) => (x.name === "STRESS" || x.name === "VMIS") && sameT(x.value, k + 1));
				const vm = sB ? max(field(sB, (v) => sB.name === "VMIS" ? v[0] : vmOf(v))) : void 0;
				steps.push({
					name,
					maxU: u,
					...vm !== void 0 ? { vmMax: vm } : {}
				});
				summary.push([`Passo ${k + 1}: ${name}`, `deslocamento máx. ${u.toFixed(4)} mm${vm !== void 0 ? `; von Mises máx. ${vm.toFixed(2)} MPa (superfície)` : ""}`]);
				metrics.push({
					key: `umax_p${k + 1}`,
					label: `Deslocamento máx. — passo ${k + 1}`,
					unit: "mm",
					value: u
				});
			});
			summary.push(["Resultados mostrados", `os do último passo calculado (${steps.at(-1)?.name ?? "—"})`]);
		}
		if (c.analysis === "modal") d.frequencies.slice(0, c.modes).forEach((f, k) => {
			summary.push([`Frequência ${k + 1}`, `${f.toFixed(2)} Hz`]);
			metrics.push({
				key: `f${k + 1}`,
				label: `Frequência ${k + 1}`,
				unit: "Hz",
				value: f
			});
		});
		if (c.analysis === "buckling") d.buckling.forEach((f, k) => {
			summary.push([`Fator de encurvadura ${k + 1}`, f.toFixed(3)]);
			metrics.push({
				key: `lambda${k + 1}`,
				label: `Fator de encurvadura ${k + 1}`,
				unit: "",
				value: f
			});
		});
	}
	if (c.probes?.length && (c.analysis === "static" || c.analysis === "thermal" || c.analysis === "dynamic")) {
		let dispB = lastOf("DISP"), stB = lastOf("STRESS"), vmB = lastOf("VMIS"), tB = lastOf("NDTEMP");
		const value = (t, q) => {
			if (q === "T") return tB?.data.get(t)?.[0];
			const si = [
				"sxx",
				"syy",
				"szz",
				"sxy",
				"syz",
				"sxz"
			].indexOf(q);
			if (si >= 0) return stB && stB.components.length >= 6 ? stB.data.get(t)?.[si] : void 0;
			if (q === "vm") {
				const v = vmB?.data.get(t);
				if (v) return v[0];
				const sv = stB?.data.get(t);
				return sv && Math.sqrt(.5 * ((sv[0] - sv[1]) ** 2 + (sv[1] - sv[2]) ** 2 + (sv[2] - sv[0]) ** 2) + 3 * (sv[3] ** 2 + sv[4] ** 2 + sv[5] ** 2));
			}
			const u = dispB?.data.get(t);
			if (!u) return void 0;
			return q === "u" ? Math.hypot(u[0], u[1], u[2]) : u["xyz".indexOf(q[1])];
		};
		const UNIT = {
			u: "mm",
			ux: "mm",
			uy: "mm",
			uz: "mm",
			vm: "MPa",
			T: "°C",
			sxx: "MPa",
			syy: "MPa",
			szz: "MPa",
			sxy: "MPa",
			syz: "MPa",
			sxz: "MPa"
		};
		const probeAt = (pr) => {
			let v, where = "";
			if (pr.group) {
				let sa = 0, sv = 0, mx = -Infinity;
				for (const { type, nodes } of elementsOf(faceBlocks(m, pr.group))) {
					const n = nodes.slice(0, FACES[type].corners);
					const ar = faceIntegrals(FACES[type].corners === 3 ? 2 : 3, n.map((t) => m.nodes.get(t))).area;
					const vals = n.map((t) => value(t, pr.quantity));
					if (vals.some((x) => x === void 0)) continue;
					sa += ar;
					sv += ar * vals.reduce((a, b2) => a + b2, 0) / n.length;
					for (const x of vals) if (Math.abs(x) > Math.abs(mx) || mx === -Infinity) mx = x;
				}
				if (sa > 0) {
					v = pr.stat === "max" ? mx : sv / sa;
					where = pr.stat === "max" ? "máximo nos nós da face" : "média na face";
				}
			} else if (pr.point) {
				let best = Infinity, tag = -1;
				for (const t of dispB?.data.keys() ?? tB?.data.keys() ?? []) {
					const p = m.nodes.get(t);
					if (!p) continue;
					const d = Math.hypot(p[0] - pr.point[0], p[1] - pr.point[1], p[2] - pr.point[2]);
					if (d < best) {
						best = d;
						tag = t;
					}
				}
				if (tag >= 0) {
					v = value(tag, pr.quantity);
					where = `nó a ${best.toFixed(2)} mm do ponto`;
				}
			}
			return {
				v,
				where
			};
		};
		for (const pr of c.probes) {
			let { v, where } = probeAt(pr);
			if (c.analysis === "dynamic" && timeHistory) {
				const vals = timeHistory.times.map((t) => {
					dispB = atTime("DISP", t);
					stB = atTime("STRESS", t);
					vmB = atTime("VMIS", t);
					return probeAt(pr).v ?? NaN;
				});
				timeHistory.series.push({
					key: pr.key,
					label: pr.name,
					unit: UNIT[pr.quantity],
					values: vals
				});
				const k = vals.reduce((a, x, i) => Math.abs(x) > Math.abs(vals[a]) || !Number.isFinite(vals[a]) ? i : a, 0);
				v = vals[k];
				where = `pico em t = ${(timeHistory.times[k] * 1e3).toPrecision(4)} ms; ${where}`;
			}
			if (v === void 0 || !Number.isFinite(v)) continue;
			metrics.push({
				key: pr.key,
				label: pr.name,
				unit: UNIT[pr.quantity],
				value: v
			});
			summary.push([`Sonda: ${pr.name}`, `${v.toPrecision(5)} ${UNIT[pr.quantity]} (${where})`]);
		}
	}
	const history = c.nonlinear && c.analysis === "static" ? allDisp.map((b) => ({
		time: b.value,
		umax: [...b.data.values()].reduce((m, v) => Math.max(m, Math.hypot(v[0], v[1], v[2])), 0),
		reaction: d.reactionHistory.find((h) => Math.abs(h.time - b.value) < 1e-5 * Math.max(1, Math.abs(b.value)))?.f ?? null
	})) : [];
	const tEnd = history.at(-1)?.time ?? 0;
	if (history.length && creep && tEnd > 1 + 1e-9) summary.push(["Incrementos", `${history.length} (carga toda + ${fmtTime(tEnd - 1)} de fluência)`]);
	else if (history.length) summary.push(["Incrementos", `${history.length} (até ${(100 * Math.min(tEnd, 1)).toFixed(0)} % da carga)`]);
	if (c.nonlinear && history.length && tEnd < 1 - 1e-6) summary.push(["Aviso", "O cálculo parou antes de aplicar toda a carga"]);
	else if (creep && history.length && tEnd < 1 + creep.time * .99999) summary.push(["Aviso", `A fluência parou aos ${fmtTime(tEnd - 1)} de ${fmtTime(creep.time)} — o CalculiX não convergiu até ao fim`]);
	if (d.reactions.length) {
		const R = d.reactions.reduce((a, b) => [
			a[0] + b[0],
			a[1] + b[1],
			a[2] + b[2]
		], [
			0,
			0,
			0
		]);
		summary.push([c.dynamic ? "Reações no último instante (N)" : "Reações totais (N)", R.map((x) => x.toFixed(2)).join(" · ")]);
	}
	const groupReactions = [];
	for (const ld of c.loads) {
		if (ld.kind !== "fixed" && ld.kind !== "displacement") continue;
		const cs = ld.kind === "displacement" ? ld.csys : void 0, loc = !!cs;
		let v = cs ? void 0 : d.setTotals?.[`N_${ld.group}`.toUpperCase()];
		const nf = cs && d.nodeForces?.[`N_${ld.group}`.toUpperCase()];
		if (cs && nf?.size) {
			v = [
				0,
				0,
				0
			];
			for (const [n, fg] of nf) {
				const ax = csysAxes(cs, m.nodes.get(n) ?? [
					0,
					0,
					0
				]), fl = ax ? csysToLocal(ax, fg) : fg;
				for (let k = 0; k < 3; k++) v[k] += fl[k];
			}
		}
		if (!v) continue;
		const f = [
			0,
			1,
			2
		].map((k) => ld.kind === "fixed" || ld.u[k] !== null ? v[k] : null);
		groupReactions.push({
			group: ld.group,
			f
		});
		f.forEach((x, k) => {
			if (x !== null) metrics.push({
				key: `R_${ld.group}_${"xyz"[k]}`,
				label: `Reação ${ld.group} ${"XYZ"[k]}${loc ? " (local)" : ""}`,
				unit: "N",
				value: x
			});
		});
		if (loc) summary.push([`Reação ${ld.group} local (N)`, f.map((x) => x === null ? "—" : x.toFixed(2)).join(" · ")]);
	}
	const isLocal = (g) => c.loads.some((l) => l.kind === "displacement" && l.group === g && !!l.csys);
	if (groupReactions.length > 1) {
		for (const g of groupReactions) if (!isLocal(g.group)) summary.push([`Reação ${g.group} (N)`, g.f.map((x) => x === null ? "—" : x.toFixed(2)).join(" · ")]);
	}
	let volume;
	if (vol) {
		const coords = new Float64Array(3 * vorder.length);
		vorder.forEach((t, i) => {
			const x = m.nodes.get(t);
			if (x) {
				coords[3 * i] = x[0];
				coords[3 * i + 1] = x[1];
				coords[3 * i + 2] = x[2];
			}
		});
		volume = volumePayload(coords, [...elementsOf(solidBlocks(m, c.bodies))].map((e) => ({
			type: e.type,
			nodes: e.nodes.map((t) => vol.vindex.get(t))
		})), fields.map((f) => full.get(f.values) ?? (vorder === order ? f.values : null)), displacements.map((u) => full.get(u.values) ?? (vorder === order ? u.values : null)));
	}
	return {
		analysis: c.analysis,
		positions,
		triangles,
		fields,
		displacements,
		frequencies: d.frequencies,
		buckling: d.buckling,
		reactions: d.reactions,
		groupReactions,
		summary,
		metrics,
		history,
		...creep ? { creepTime: creep.time } : {},
		timeHistory,
		...steps ? { steps } : {},
		hypotheses: c.hypotheses,
		...volume ? { volume } : {}
	};
}
// src/sim/calculix.ts
/**
* Elemento do CalculiX: tetraedros C3D4/C3D10; hexaedros lineares com modos incompatíveis (C3D8I,
* sem bloqueio por corte em flexão — por omissão), integração completa (C3D8) ou reduzida (C3D8R,
* controlo de hourglass); quadráticos com integração reduzida (C3D20R, por omissão) ou completa
* (C3D20). Na térmica, sempre integração completa.
*/
function ccxElement(st, integration, thermal = false) {
	if (st.kind === "tet") return st.order === 2 ? "C3D10" : "C3D4";
	if (thermal) return st.order === 2 ? "C3D20" : "C3D8";
	if (st.order === 2) return integration === "full" ? "C3D20" : "C3D20R";
	return integration === "full" ? "C3D8" : integration === "reduced" ? "C3D8R" : "C3D8I";
}
/**
* Pesos da mola por nó (somam 1): integrais nodais ∫Nᵢ dA (ou dL) de faces ou linhas, só as
* positivas (os cantos do quad8, negativos, ficam sem mola).
*/
function springWeights(items) {
	const w = /* @__PURE__ */ new Map();
	for (const t of items) t.n.forEach((n, i) => {
		if (t.nodal[i] > 0) w.set(n, (w.get(n) ?? 0) + t.nodal[i]);
	});
	const s = [...w.values()].reduce((a, b) => a + b, 0);
	if (!(s > 0)) return /* @__PURE__ */ new Map();
	for (const [n, v] of w) if (v / s > 1e-12) w.set(n, v / s);
	else w.delete(n);
	return new Map([...w].sort((a, b) => a[0] - b[0]));
}
const trimNum = (s) => {
	const [mt, ex] = s.split("e");
	return (mt.includes(".") ? mt.replace(/\.?0+$/, "") : mt) + (ex ? `e${ex}` : "");
};
const fmt$1 = (x) => Number.isInteger(x) ? String(x) : trimNum(x.toPrecision(10));
/** Análises que correm com laminado em casca (com densidade por camada, a modal e a encurvadura também funcionam). */
const LAMINATE_ANALYSES = [
	"static",
	"modal",
	"buckling",
	"dynamic",
	"thermal"
];
function calculixDeck(c, m) {
	const warnings = [];
	const groupsOfBodies = c.bodies?.length ? c.bodies.map((b) => b.group) : ["SOLID"];
	const thermal = c.analysis === "thermal";
	const tField = c.loads.find((l) => l.kind === "thermalField");
	if (c.shell && c.bodies?.length) throw new Error("Casca: só um corpo");
	const regions = c.shell?.regions?.filter((r) => r.plies.length) ?? [];
	const plies = c.shell?.plies?.length ? c.shell.plies : regions.length ? [] : void 0;
	const off = c.shell?.offset ? `, OFFSET=${fmt$1(c.shell.offset)}` : "";
	if (plies && !LAMINATE_ANALYSES.includes(c.analysis)) throw new Error("Laminado em casca: só estática, modal, encurvadura, dinâmica ou térmica nesta versão");
	if (plies && shellBlocks(m).some((b) => b.type !== 9)) throw new Error("Laminado em casca: requer malha de ordem 2 (S6)");
	if (!c.shell && !solidBlocks(m, c.bodies).length) throw new Error(`A malha não tem elementos de volume nos grupos ${groupsOfBodies.join(", ")}`);
	const elems = [];
	const bodyRange = [];
	if (c.shell) {
		const blocks = shellBlocks(m);
		if (!blocks.length) throw new Error("A malha não tem elementos de casca (grupo SHELL)");
		for (const b of blocks) {
			const fn = c.faces[b.entity - 1]?.normal;
			for (const e of elementsOf([b])) {
				const [a, p, q] = e.nodes.slice(0, 3).map((t) => m.nodes.get(t));
				const u = [
					p[0] - a[0],
					p[1] - a[1],
					p[2] - a[2]
				], v = [
					q[0] - a[0],
					q[1] - a[1],
					q[2] - a[2]
				];
				const nz = fn ? fn[0] * (u[1] * v[2] - u[2] * v[1]) + fn[1] * (u[2] * v[0] - u[0] * v[2]) + fn[2] * (u[0] * v[1] - u[1] * v[0]) : 1;
				const order = e.type === 9 ? nz < 0 ? [
					0,
					2,
					1,
					5,
					4,
					3
				] : [
					0,
					1,
					2,
					3,
					4,
					5
				] : nz < 0 ? [
					0,
					2,
					1
				] : [
					0,
					1,
					2
				];
				elems.push({
					type: e.type === 9 ? "S6" : "S3",
					n: order.map((i) => e.nodes[i]),
					face: b.entity
				});
			}
		}
	} else for (const g of groupsOfBodies) {
		const first = elems.length + 1;
		for (const e of elementsOf(solidBlocks(m, [{ group: g }]))) {
			const st = SOLIDS[e.type];
			elems.push({
				type: ccxElement(st, c.mesh.integration, thermal),
				st,
				n: st.toCcx.map((i) => e.nodes[i])
			});
		}
		if (elems.length < first) throw new Error(`O corpo ${g} não tem elementos na malha`);
		bodyRange.push([first, elems.length]);
	}
	const faceOf = /* @__PURE__ */ new Map();
	elems.forEach((e, i) => e.st ? e.st.faces.forEach((f, j) => faceOf.set(faceKey(f.map((q) => e.n[q])), [i + 1, j + 1])) : faceOf.set(faceKey(e.n.slice(0, 3)), [i + 1, 0]));
	const used = /* @__PURE__ */ new Set();
	for (const e of elems) for (const n of e.n) used.add(n);
	const bfaces = (name) => [...elementsOf(faceBlocks(m, name))].map(({ type, nodes }) => {
		const corners = nodes.slice(0, FACES[type].corners);
		return {
			n: nodes,
			corners,
			...faceIntegrals(type, nodes.map((t) => m.nodes.get(t))),
			face: faceOf.get(faceKey(corners))
		};
	});
	const groupArea = {};
	const tris = {};
	for (const name of Object.keys(c.groups)) {
		tris[name] = bfaces(name);
		groupArea[name] = tris[name].reduce((s, t) => s + t.area, 0);
		if (!tris[name].length) warnings.push(`O grupo ${name} não tem faces na malha`);
		if (tris[name].some((t) => !t.face)) warnings.push(`Grupo ${name}: faces sem face de elemento correspondente`);
	}
	const lines = {};
	const groupLength = {};
	for (const name of Object.keys(c.edgeGroups ?? {})) {
		lines[name] = [...elementsOf(edgeBlocks(m, name))].map(({ type, nodes }) => ({
			n: nodes,
			...lineIntegrals(type, nodes.map((t) => m.nodes.get(t)))
		}));
		groupLength[name] = lines[name].reduce((s, l) => s + l.length, 0);
		if (!lines[name].length) warnings.push(`O grupo ${name} não tem linhas na malha`);
		if (lines[name].some((l) => l.n.some((x) => !used.has(x)))) warnings.push(`Grupo ${name}: nós das arestas fora dos elementos de volume`);
	}
	const L = [];
	L.push("*HEADING", `${safeText(c.title).replace(/^[\s*]+/, "")} — gerado pelo CAD protótipo`);
	for (const h of c.hypotheses) L.push(`** ${safeText(h, Infinity)}`);
	L.push("** Unidades: mm, N, MPa, t, s");
	L.push("*NODE, NSET=NALL");
	for (const [t, p] of [...m.nodes].sort((a, b) => a[0] - b[0])) if (used.has(t)) L.push(`${t}, ${fmt$1(p[0])}, ${fmt$1(p[1])}, ${fmt$1(p[2])}`);
	elems.forEach((e, i) => {
		if (i === 0 || elems[i - 1].type !== e.type) L.push(`*ELEMENT, TYPE=${e.type}, ELSET=EALL`);
		L.push(e.n.length > 15 ? `${i + 1}, ${e.n.slice(0, 15).join(", ")},\n${e.n.slice(15).join(", ")}` : `${i + 1}, ${e.n.join(", ")}`);
	});
	const nodesOf = {};
	for (const [name, list] of Object.entries({
		...tris,
		...lines
	})) {
		const ns = nodesOf[name] = [...new Set(list.flatMap((t) => t.n))].sort((a, b) => a - b);
		L.push(`*NSET, NSET=N_${name}`);
		for (let k = 0; k < ns.length; k += 12) L.push(ns.slice(k, k + 12).join(", ") + ",");
	}
	const nodeCs = /* @__PURE__ */ new Map();
	if (!thermal) for (const ld of c.loads) {
		if (ld.kind !== "displacement" && ld.kind !== "spring" || !ld.csys) continue;
		const cs = ld.csys;
		csysAxes(cs, cs.type === "cyl" ? cs.b : void 0);
		let onAxis = 0;
		for (const n of nodesOf[ld.group] ?? []) {
			const prev = nodeCs.get(n);
			if (prev && JSON.stringify(prev) !== JSON.stringify(cs)) throw new Error(`Referencial local de ${ld.group}: há nós com outro referencial local (um nó só pode ter um)`);
			nodeCs.set(n, cs);
			if (!csysAxes(cs, m.nodes.get(n))) onAxis++;
		}
		if (onAxis) warnings.push(`Referencial cilíndrico de ${ld.group}: ${pl(onAxis, "nó", "nós")} sobre o eixo, sem direção radial definida`);
		L.push(`*TRANSFORM, NSET=N_${ld.group}, TYPE=${cs.type === "cyl" ? "C" : "R"}`, [...cs.a, ...cs.b].map(fmt$1).join(", "));
	}
	for (const ld of c.loads) {
		if (ld.kind !== "fixed" && ld.kind !== "displacement" && ld.kind !== "spring" || "csys" in ld && ld.csys || !nodeCs.size) continue;
		if ((nodesOf[ld.group] ?? []).some((n) => nodeCs.has(n)) && ld.kind !== "fixed") warnings.push(`${ld.group}: partilha nós com um grupo em referencial local — nesses nós as direções são as locais`);
	}
	const dofSets = [
		0,
		1,
		2
	].map((k) => c.loads.flatMap((ld) => ld.kind === "fixed" || ld.kind === "displacement" && !ld.csys && ld.u[k] !== null ? [`N_${ld.group}`] : []));
	if (!thermal) dofSets.forEach((sets, k) => {
		if (sets.length) L.push(`*NSET, NSET=N_R${"XYZ"[k]}`, ...sets.map((x) => `${x},`));
	});
	const material = (name, mat, shell = false) => {
		const head = [`*MATERIAL, NAME=${name}`, `** ${safeText(mat.name)}${mat.source ? ` (${safeText(mat.source)})` : ""}`];
		if (mat.models?.failure) warnings.push(`CalculiX: o critério de rotura ${FAILURE_LABEL[mat.models.failure.type]} do material ${mat.name} não é exportado (o ccx não tem dano nem erosão; use o OpenRadioss)`);
		if (hasModels(withoutFailure(mat.models))) {
			mat = {
				...mat,
				models: withoutFailure(mat.models)
			};
			const dyn = c.dynamic ? {
				alpha: c.dynamic.alpha,
				beta: c.dynamic.beta
			} : void 0;
			const out = materialModelCards(name, mat, {
				thermal,
				plasticity: !!c.nonlinear?.plasticity,
				creep: c.analysis === "static" && !!c.nonlinear?.creep,
				dynamic: dyn,
				tRef: tField?.tRef,
				shell,
				fmt: fmt$1,
				warnings
			});
			L.push(...out.pre, ...head, ...out.lines);
			return out.section;
		}
		L.push(...head);
		if (thermal) {
			if (!(mat.k > 0)) throw new Error(`Térmico: o material ${mat.name} não tem condutividade térmica k`);
			L.push("*CONDUCTIVITY", fmt$1(mat.k));
			return "";
		}
		L.push("*ELASTIC", `${fmt$1(mat.E)}, ${fmt$1(mat.nu)}`, "*DENSITY", fmt$1(mat.density * 1e-9));
		if (c.dynamic && (c.dynamic.alpha || c.dynamic.beta)) L.push(`*DAMPING, ALPHA=${fmt$1(c.dynamic.alpha)}, BETA=${fmt$1(c.dynamic.beta)}`);
		if (mat.alpha) L.push(tField ? `*EXPANSION, ZERO=${fmt$1(tField.tRef)}` : "*EXPANSION", fmt$1(mat.alpha));
		if (c.nonlinear?.plasticity) {
			if (!(mat.yield > 0)) throw new Error(`Plasticidade: o material ${mat.name} não tem tensão de cedência`);
			if (mat.plasticCurve?.length) {
				L.push("*PLASTIC", ...mat.plasticCurve.map(([s, ep]) => `${fmt$1(s)}, ${fmt$1(ep)}`));
				return "";
			}
			const Et = mat.tangent ?? 0, Hp = mat.E * Et / (mat.E - Et);
			L.push("*PLASTIC", `${fmt$1(mat.yield)}, 0.`, `${fmt$1(mat.yield + Hp)}, 1.`);
		}
		return "";
	};
	if ((plies?.length || regions.length || c.solidLaminate) && hasModels(c.material.models)) warnings.push(`Material ${c.material.name}: as leis avançadas não se aplicam às camadas do laminado (usam as propriedades de cada camada)`);
	if (c.bodies?.length) c.bodies.forEach((b, k) => {
		L.push(`*ELSET, ELSET=${b.group}, GENERATE`, `${bodyRange[k][0]}, ${bodyRange[k][1]}, 1`);
		const or = material(`MAT_${b.group}`, b.material);
		L.push(`*SOLID SECTION, ELSET=${b.group}, MATERIAL=MAT_${b.group}${or}`);
	});
	else if (c.shell) {
		if (plies) {
			const a = c.shell.axis ?? [
				1,
				0,
				0
			];
			const b = Math.abs(a[2]) < .9 ? [
				-a[1],
				a[0],
				0
			] : [
				0,
				-a[2],
				a[1]
			];
			const n = shellLayerCount(c);
			const ortho = (pre, ps) => ps.forEach((p, k) => {
				L.push(`*MATERIAL, NAME=MAT_${pre}P${k + 1}`, `** camada ${k + 1}${p.label ? ` — ${p.label}` : ""}`);
				if (thermal) {
					const k1 = p.k ?? c.material.k, k2 = p.k2 ?? k1;
					if (!(k1 > 0) || !(k2 > 0)) throw new Error(`Camada ${k + 1}: falta a condutividade térmica (k) da camada ou do material`);
					if (k2 === k1) L.push("*CONDUCTIVITY", fmt$1(k1));
					else L.push("*CONDUCTIVITY, TYPE=ORTHO", [
						k1,
						k2,
						k2
					].map(fmt$1).join(", "));
				} else {
					{
						const q = plyConstants3D(p);
						L.push("*ELASTIC, TYPE=ENGINEERING CONSTANTS", q.slice(0, 8).map(fmt$1).join(", "), `${fmt$1(q[8])}, 0`);
					}
					L.push("*DENSITY", fmt$1(c.material.density * 1e-9));
				}
				L.push(`*ORIENTATION, NAME=OR_${pre}P${k + 1}, SYSTEM=RECTANGULAR`, [...a, ...b].map(fmt$1).join(", "), `3, ${fmt$1(p.theta)}`);
			});
			const composite = (set, pre, ps) => L.push(`*SHELL SECTION, ELSET=${set}, COMPOSITE${off}`, ...splitPlies(ps, n).map(({ ply, of }) => `${fmt$1(ply.t)}, , MAT_${pre}P${of + 1}, OR_${pre}P${of + 1}`));
			if (!regions.length) {
				ortho("", plies);
				composite("EALL", "", plies);
			} else {
				const sets = regions.map(() => []), base = [];
				elems.forEach((e, i) => {
					if (e.face === void 0) return;
					const r = regions.findIndex((g) => g.faces.includes(e.face));
					(r < 0 ? base : sets[r]).push(i + 1);
				});
				const elset = (name, ids) => {
					L.push(`*ELSET, ELSET=${name}`);
					for (let i = 0; i < ids.length; i += 16) L.push(ids.slice(i, i + 16).join(", "));
				};
				sets.forEach((ids, r) => {
					if (!ids.length) throw new Error(`Laminado em casca: a região ${r + 1} (faces ${regions[r].faces.join(", ")}) não tem elementos`);
					elset(`E_R${r + 1}`, ids);
					ortho(`R${r + 1}_`, regions[r].plies);
					composite(`E_R${r + 1}`, `R${r + 1}_`, regions[r].plies);
				});
				if (base.length) {
					elset("E_BASE", base);
					if (plies.length) {
						ortho("", plies);
						composite("E_BASE", "", plies);
					} else {
						material("MAT", c.material, true);
						const t = c.shell.thickness;
						if (n > 1) L.push(`*SHELL SECTION, ELSET=E_BASE, COMPOSITE${off}`, ...Array.from({ length: n }, () => `${fmt$1(t / n)}, , MAT`));
						else L.push(`*SHELL SECTION, ELSET=E_BASE, MATERIAL=MAT${off}`, fmt$1(t));
					}
				}
			}
		} else {
			material("MAT", c.material, true);
			L.push(`*SHELL SECTION, ELSET=EALL, MATERIAL=MAT${off}`, fmt$1(c.shell.thickness));
		}
	} else if (c.solidLaminate) {
		const { plies, z0 } = c.solidLaminate;
		const tops = [];
		plies.reduce((z, p) => (tops.push(z + p.t), z + p.t), z0);
		const sets = plies.map(() => []);
		elems.forEach((e, i) => {
			const nc = e.st?.corners ?? e.n.length;
			let z = 0;
			for (let j = 0; j < nc; j++) z += m.nodes.get(e.n[j])[2];
			z /= nc;
			if (z < z0 - 1e-9 || z > tops[tops.length - 1] + 1e-9) throw new Error(`Laminado sólido: há elementos fora das camadas (z = ${fmt$1(z)}, laminado de ${fmt$1(z0)} a ${fmt$1(tops[tops.length - 1])} mm)`);
			sets[Math.max(0, tops.findIndex((t) => z <= t + 1e-9))].push(i + 1);
		});
		plies.forEach((p, k) => {
			if (!sets[k].length) throw new Error(`Laminado sólido, camada ${k + 1}: sem elementos (refine a malha ou parta em z nas interfaces)`);
			L.push(`*ELSET, ELSET=PLY_${k + 1}`);
			for (let j = 0; j < sets[k].length; j += 16) L.push(sets[k].slice(j, j + 16).join(", "));
			L.push(`*MATERIAL, NAME=MAT_SL${k + 1}`, `** camada ${k + 1}${p.label ? ` — ${p.label}` : ""}`);
			const q = plyConstants3D(p);
			L.push("*ELASTIC, TYPE=ENGINEERING CONSTANTS", q.slice(0, 8).map(fmt$1).join(", "), `${fmt$1(q[8])}, 0`);
			L.push("*DENSITY", fmt$1(c.material.density * 1e-9));
			if (c.material.alpha) L.push(tField ? `*EXPANSION, ZERO=${fmt$1(tField.tRef)}` : "*EXPANSION", fmt$1(c.material.alpha));
			L.push(`*ORIENTATION, NAME=OR_SL${k + 1}, SYSTEM=RECTANGULAR`, "1., 0., 0., 0., 1., 0.", `3, ${fmt$1(p.theta)}`);
			L.push(`*SOLID SECTION, ELSET=PLY_${k + 1}, MATERIAL=MAT_SL${k + 1}, ORIENTATION=OR_SL${k + 1}`);
		});
	} else {
		const or = material("MAT", c.material);
		L.push(`*SOLID SECTION, ELSET=EALL, MATERIAL=MAT${or}`);
	}
	const Emax = c.bodies?.length ? Math.max(...c.bodies.map((b) => b.material.E)) : c.material.E;
	const interactions = /* @__PURE__ */ new Set();
	for (const t of c.ties ?? []) {
		const master = (tris[t.master] ?? []).filter((x) => x.face);
		if (!(t.slaveNodes ? !!nodesOf[t.slave]?.length : !!tris[t.slave]?.length) || !master.length) {
			warnings.push(`Contacto ${t.name}: ${t.slaveNodes && master.length ? "nós" : "faces"} sem malha`);
			continue;
		}
		if (t.kind === "contact") {
			if (t.slaveNodes) L.push(`*SURFACE, NAME=S_${t.slave}, TYPE=NODE`, `N_${t.slave}`);
			else L.push(`*SURFACE, NAME=S_${t.slave}, TYPE=ELEMENT`, ...tris[t.slave].filter((x) => x.face).map((x) => `${x.face[0]}, S${x.face[1]}`));
			L.push(`*SURFACE, NAME=S_${t.master}, TYPE=ELEMENT`, ...master.map((x) => `${x.face[0]}, S${x.face[1]}`));
			const si = t.interaction ?? `SI_${t.name}`;
			if (!interactions.has(si)) {
				interactions.add(si);
				const n = t.normal ?? { kind: "linear" };
				const K = n.kind === "linear" ? n.k ?? 20 * Emax : n.kind === "hard" ? n.k ?? 100 * Emax : 20 * Emax;
				L.push(`*SURFACE INTERACTION, NAME=${si}`);
				if (n.kind === "exponential") L.push("*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=EXPONENTIAL", `${fmt$1(n.c0)}, ${fmt$1(n.p0)}`);
				else if (n.kind === "tabular") L.push("*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=TABULAR", ...n.table.map(([p, d]) => `${fmt$1(p)}, ${fmt$1(d)}`));
				else L.push("*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=LINEAR", `${fmt$1(K)}`);
				if ((t.mu ?? 0) > 0) L.push("*FRICTION", `${fmt$1(t.mu)}, ${fmt$1(t.stick ?? K / 100)}`);
			}
			const n2s = t.formulation === "n2s" || !!t.slaveNodes;
			const opts = `${t.smallSliding && n2s ? ", SMALL SLIDING" : ""}${t.adjust ? `, ADJUST=${fmt$1(t.adjust)}` : ""}`;
			L.push(`*CONTACT PAIR, INTERACTION=${si}, TYPE=${n2s ? "NODE TO SURFACE" : "SURFACE TO SURFACE"}${opts}`, `S_${t.slave}, S_${t.master}`);
			if (t.gap !== void 0) L.push(`*CLEARANCE, MASTER=S_${t.master}, SLAVE=S_${t.slave}, VALUE=${fmt$1(t.gap)}`);
			continue;
		}
		L.push(`*SURFACE, NAME=S_${t.slave}, TYPE=NODE`, `N_${t.slave}`);
		L.push(`*SURFACE, NAME=S_${t.master}, TYPE=ELEMENT`, ...master.map((x) => `${x.face[0]}, S${x.face[1]}`));
		L.push(`*TIE, NAME=${t.name}, POSITION TOLERANCE=${fmt$1(t.tolerance)}${t.adjust === false ? ", ADJUST=NO" : ""}`, `S_${t.slave}, S_${t.master}`);
	}
	let eid = elems.length;
	c.loads.forEach((ld, j) => {
		if (ld.kind !== "spring") return;
		if (thermal) {
			warnings.push(`Mola ${ld.group}: ignorada na análise térmica`);
			return;
		}
		const w = springWeights(lines[ld.group] ?? tris[ld.group] ?? []);
		if (!w.size) {
			warnings.push(`Mola ${ld.group}: grupo sem nós na malha`);
			return;
		}
		ld.k.forEach((k, d) => {
			if (!(k > 0)) return;
			const byK = /* @__PURE__ */ new Map();
			for (const [n, wi] of w) {
				const s = fmt$1(k * wi);
				byK.set(s, [...byK.get(s) ?? [], n]);
			}
			let q = 0;
			for (const [s, ns] of byK) {
				const set = `SP${j + 1}${"XYZ"[d]}${++q}`;
				L.push(`*ELEMENT, TYPE=SPRING1, ELSET=${set}`, ...ns.map((n) => `${++eid}, ${n}`), `*SPRING, ELSET=${set}`, String(d + 1), s);
			}
		});
	});
	const massW = /* @__PURE__ */ new Map();
	c.loads.forEach((ld, j) => {
		if (ld.kind !== "mass") return;
		if (thermal) {
			warnings.push(`Massa ${ld.group}: ignorada na análise térmica`);
			return;
		}
		const w = springWeights(lines[ld.group] ?? tris[ld.group] ?? []);
		if (!w.size) {
			warnings.push(`Massa ${ld.group}: grupo sem nós na malha`);
			return;
		}
		if (!(ld.m > 0)) return;
		massW.set(j, w);
		const byM = /* @__PURE__ */ new Map();
		for (const [n, wi] of w) {
			const s = fmt$1(ld.m * wi);
			byM.set(s, [...byM.get(s) ?? [], n]);
		}
		let q = 0;
		for (const [s, ns] of byM) {
			const set = `MS${j + 1}_${++q}`;
			L.push(`*ELEMENT, TYPE=MASS, ELSET=${set}`, ...ns.map((n) => `${++eid}, ${n}`), `*MASS, ELSET=${set}`, s);
		}
	});
	const cpl = /* @__PURE__ */ new Map();
	let nid = 0;
	for (const k of m.nodes.keys()) if (k > nid) nid = k;
	c.loads.forEach((ld, j) => {
		if (ld.kind !== "coupling") return;
		if (thermal) {
			warnings.push(`Acoplamento ${ld.group}: ignorado na análise térmica`);
			return;
		}
		const faces = (tris[ld.group] ?? []).filter((t) => t.face);
		if (!(lines[ld.group]?.length || tris[ld.group]?.length)) {
			warnings.push(`Acoplamento ${ld.group}: grupo sem nós na malha`);
			return;
		}
		const r = ++nid, q = ld.mode === "rigid" ? ++nid : void 0;
		L.push(`*NODE, NSET=NREF${j + 1}`, `${r}, ${ld.point.map(fmt$1).join(", ")}`);
		if (q) L.push(`${q}, ${ld.point.map(fmt$1).join(", ")}`, `*RIGID BODY, NSET=N_${ld.group}, REF NODE=${r}, ROT NODE=${q}`);
		else {
			if (!faces.length) throw new Error(`Acoplamento distribuído ${ld.group}: precisa de faces da malha`);
			L.push(`*SURFACE, NAME=SC${j + 1}, TYPE=ELEMENT`, ...faces.map((t) => `${t.face[0]}, S${t.face[1]}`));
			L.push(`*COUPLING, REF NODE=${r}, SURFACE=SC${j + 1}, CONSTRAINT NAME=CP${j + 1}`, "*DISTRIBUTING", "1, 6");
		}
		cpl.set(ld, {
			r,
			q
		});
	});
	if (thermal) L.push("*INITIAL CONDITIONS, TYPE=TEMPERATURE", "NALL, 20.");
	else if (tField) L.push("*INITIAL CONDITIONS, TYPE=TEMPERATURE", `NALL, ${fmt$1(tField.tRef)}`);
	const v0 = c.dynamic?.v0;
	if (v0) L.push("*INITIAL CONDITIONS, TYPE=VELOCITY", ...v0.flatMap((v, k) => v ? [`NALL, ${k + 1}, ${fmt$1(v * 1e3)}`] : []));
	const stepCards = (k) => {
		const bcs = [], loads = [], bcsAmp = [], bcsVel = [];
		const cload = /* @__PURE__ */ new Map();
		const moments = [];
		for (const ld of c.loads) {
			if (k !== void 0 && !activeIn(ld, k)) continue;
			switch (ld.kind) {
				case "fixed":
					bcs.push(`N_${ld.group}, 1, ${c.shell ? 6 : 3}`);
					break;
				case "displacement":
					ld.u.forEach((u, k) => {
						if (u !== null) (c.dynamic && u !== 0 ? ld.velocity ? bcsVel : bcsAmp : bcs).push(`N_${ld.group}, ${k + 1}, ${k + 1}, ${fmt$1(ld.velocity && u ? u * 1e3 : u)}`);
					});
					break;
				case "temperature":
					bcs.push(`N_${ld.group}, 11, 11, ${fmt$1(ld.t)}`);
					break;
				case "pointForce": {
					let best = -1, bd = Infinity;
					for (const t of used) {
						const q = m.nodes.get(t);
						if (!q) continue;
						const d = (q[0] - ld.point[0]) ** 2 + (q[1] - ld.point[1]) ** 2 + (q[2] - ld.point[2]) ** 2;
						if (d < bd) {
							bd = d;
							best = t;
						}
					}
					if (best < 0) {
						warnings.push("Força pontual sem nó da malha");
						break;
					}
					const acc = cload.get(best) ?? [
						0,
						0,
						0
					];
					for (let k = 0; k < 3; k++) acc[k] += ld.f[k];
					cload.set(best, acc);
					warnings.push(`Força pontual aplicada no nó ${best}, a ${Math.sqrt(bd).toFixed(2)} mm do ponto pedido: tensões locais irreais, só a resposta global é válida`);
					break;
				}
				case "force": {
					const edge = !!lines[ld.group];
					const A = edge ? groupLength[ld.group] : groupArea[ld.group];
					if (!(A > 0)) {
						warnings.push(`Força no grupo ${ld.group} sem ${edge ? "comprimento" : "área"}`);
						break;
					}
					for (const t of edge ? lines[ld.group] : tris[ld.group]) t.n.forEach((n, i) => {
						if (t.nodal[i] === 0) return;
						const acc = cload.get(n) ?? [
							0,
							0,
							0
						];
						for (let k = 0; k < 3; k++) acc[k] += ld.f[k] * t.nodal[i] / A;
						cload.set(n, acc);
					});
					break;
				}
				case "pressure":
					loads.push("*DLOAD");
					for (const t of tris[ld.group]) if (t.face) loads.push(c.shell ? `${t.face[0]}, P, ${fmt$1(-ld.p)}` : `${t.face[0]}, P${t.face[1]}, ${fmt$1(ld.p)}`);
					break;
				case "gravity": {
					const g = Math.hypot(...ld.g);
					if (g > 0) loads.push("*DLOAD", `EALL, GRAV, ${fmt$1(g)}, ${ld.g.map((x) => fmt$1(x / g)).join(", ")}`);
					c.loads.forEach((mb, j) => {
						if (mb.kind !== "mass") return;
						for (const [n, wi] of massW.get(j) ?? []) {
							const acc = cload.get(n) ?? [
								0,
								0,
								0
							];
							for (let k = 0; k < 3; k++) acc[k] += mb.m * wi * ld.g[k];
							cload.set(n, acc);
						}
					});
					break;
				}
				case "thermalField": {
					const T = thermalFieldAt(ld);
					loads.push("*TEMPERATURE");
					for (const [n, p] of [...m.nodes].sort((a, b) => a[0] - b[0])) if (used.has(n)) loads.push(`${n}, ${fmt$1(T(p))}`);
					break;
				}
				case "convection":
					loads.push("*FILM");
					for (const t of tris[ld.group]) if (t.face) loads.push(`${t.face[0]}, F${c.shell ? 2 : t.face[1]}, ${fmt$1(ld.tInf)}, ${fmt$1(ld.h * .001)}`);
					break;
				case "heatFlux":
					loads.push("*DFLUX");
					for (const t of tris[ld.group]) if (t.face) loads.push(`${t.face[0]}, S${c.shell ? 2 : t.face[1]}, ${fmt$1(ld.q * .001)}`);
					break;
				case "spring": break;
				case "mass": break;
				case "coupling": {
					const p = cpl.get(ld);
					if (!p) break;
					const add = (n, v) => {
						const acc = cload.get(n) ?? [
							0,
							0,
							0
						];
						for (let k = 0; k < 3; k++) acc[k] += v[k];
						cload.set(n, acc);
					};
					add(p.r, ld.f);
					if (p.q) add(p.q, ld.mo);
					else ld.mo.forEach((x, k) => {
						if (Math.abs(x) > 0) moments.push(`${p.r}, ${k + 4}, ${fmt$1(x)}`);
					});
					break;
				}
			}
		}
		const dofNodes = dofSets.map((sets) => new Set(sets.flatMap((n) => (tris[n.slice(2)] ?? lines[n.slice(2)])?.flatMap((t) => t.n) ?? [])));
		const supportLoad = [
			0,
			0,
			0
		];
		for (const [n, f] of cload) for (let k = 0; k < 3; k++) if (dofNodes[k].has(n)) supportLoad[k] += f[k];
		for (const ld of c.loads) {
			if (ld.kind !== "pressure" || k !== void 0 && !activeIn(ld, k)) continue;
			for (const t of tris[ld.group]) {
				if (!t.face) continue;
				const el = elems[t.face[0] - 1];
				const nv = t.vec.reduce((s, v) => [
					s[0] + v[0],
					s[1] + v[1],
					s[2] + v[2]
				], [
					0,
					0,
					0
				]);
				let sgn;
				if (!el.st) {
					const [a, p, q] = el.n.slice(0, 3).map((x) => m.nodes.get(x));
					const u = [
						p[0] - a[0],
						p[1] - a[1],
						p[2] - a[2]
					], v = [
						q[0] - a[0],
						q[1] - a[1],
						q[2] - a[2]
					];
					sgn = Math.sign(nv[0] * (u[1] * v[2] - u[2] * v[1]) + nv[1] * (u[2] * v[0] - u[0] * v[2]) + nv[2] * (u[0] * v[1] - u[1] * v[0])) || 1;
				} else {
					const e = el.n.slice(0, el.st.corners).map((x) => m.nodes.get(x));
					const ce = [
						0,
						1,
						2
					].map((q) => e.reduce((s, p) => s + p[q], 0) / e.length);
					const A = m.nodes.get(t.n[0]);
					sgn = Math.sign(nv[0] * (A[0] - ce[0]) + nv[1] * (A[1] - ce[1]) + nv[2] * (A[2] - ce[2])) || 1;
				}
				t.n.forEach((nd, i) => {
					for (let k = 0; k < 3; k++) if (dofNodes[k].has(nd)) supportLoad[k] += -ld.p * sgn * t.vec[i][k];
				});
			}
		}
		if (cload.size) {
			loads.push("*CLOAD");
			for (const [n, fg] of cload) {
				const cs = nodeCs.get(n), ax = cs && csysAxes(cs, m.nodes.get(n));
				(ax ? csysToLocal(ax, fg) : fg).forEach((x, k) => {
					if (Math.abs(x) > 0) loads.push(`${n}, ${k + 1}, ${fmt$1(x)}`);
				});
			}
		}
		if (moments.length) loads.push("*CLOAD", ...moments);
		return {
			bcs,
			bcsAmp,
			bcsVel,
			loads,
			supportLoad
		};
	};
	const nSteps = c.analysis === "static" && (c.steps?.length ?? 0) > 1 ? c.steps.length : 1;
	const cards = nSteps > 1 ? c.steps.map((_, k) => stepCards(k)) : [stepCards()];
	const nl = c.analysis === "static" ? c.nonlinear : void 0;
	const contact = (c.ties ?? []).some((t) => t.kind === "contact");
	const hyper = !thermal && (c.bodies?.length ? c.bodies.map((b) => b.material) : [c.material]).some(isHyperelastic);
	if (hyper && c.analysis === "buckling") throw new Error("Encurvadura: o material hiperelástico não é suportado pelo CalculiX no *BUCKLE — use uma análise estática não linear");
	if (hyper && (c.analysis === "static" || c.dynamic) && !nl?.geometry) warnings.push("Material hiperelástico: o passo corre com NLGEOM (grandes deformações)");
	let dyn;
	if (c.dynamic) {
		const D = c.dynamic;
		const shellMat = () => {
			const all = plies?.length ? plies : regions.flatMap((r) => r.plies);
			const base = regions.length ? [{
				E: c.material.E,
				nu: c.material.nu
			}] : [];
			const mats = [...all.map((p) => ({
				E: Math.max(p.e1, p.e2),
				nu: p.nu12
			})), ...base];
			return mats.length ? {
				E: Math.max(...mats.map((x) => x.E)),
				nu: Math.max(...mats.map((x) => x.nu)),
				density: c.material.density
			} : c.material;
		};
		const st = D.dt !== void 0 ? void 0 : c.shell ? stableIncrementShell(m, shellMat()) : stableIncrement(m, c.bodies?.length ? c.bodies.map((b) => ({
			group: b.group,
			...b.material
		})) : [{
			group: "SOLID",
			...c.material
		}]);
		if (st && !Number.isFinite(st.dt)) throw new Error("Dinâmica explícita: a malha não tem elementos para calcular o passo estável");
		const dt = D.dt ?? st.dt;
		const increments = Math.ceil(D.duration / dt - 1e-9);
		if (increments > 2e6) throw new Error(`Dinâmica: ${increments} incrementos — reduza a duração ou aumente os elementos (o passo estável é ${dt.toExponential(2)} s)`);
		dyn = {
			dt,
			increments,
			frequency: Math.max(1, Math.round(increments / D.frames)),
			stable: !!st
		};
		L.push("*AMPLITUDE, NAME=A1");
		for (let k = 0; k < D.amplitude.length; k += 4) L.push(D.amplitude.slice(k, k + 4).flatMap(([t, v]) => [fmt$1(t), fmt$1(v)]).join(", "));
		if (cards[0].bcsVel.length) {
			const A2 = amplitudeIntegral(D.amplitude, D.duration);
			L.push("*AMPLITUDE, NAME=A2");
			for (let k = 0; k < A2.length; k += 4) L.push(A2.slice(k, k + 4).flatMap(([t, v]) => [fmt$1(t), fmt$1(v)]).join(", "));
		}
		const ld0 = cards[0].loads;
		for (let i = 0; i < ld0.length; i++) if (/^\*(CLOAD|DLOAD|DFLUX|FILM)$/.test(ld0[i])) ld0[i] += ", AMPLITUDE=A1";
	}
	if (contact && c.analysis !== "static") throw new Error("Contacto com separação: só em análises estáticas (use contacto colado nas modais/encurvadura/térmicas)");
	const cardsOf = (cd, k) => {
		if (k === 0) {
			if (cd.bcs.length) L.push("*BOUNDARY", ...cd.bcs);
			if (cd.bcsAmp.length) L.push("*BOUNDARY, AMPLITUDE=A1", ...cd.bcsAmp);
			if (cd.bcsVel.length) L.push("*BOUNDARY, AMPLITUDE=A2", ...cd.bcsVel);
			if (c.analysis !== "modal") L.push(...cd.loads);
			return;
		}
		L.push("*BOUNDARY, OP=NEW", ...cd.bcs);
		for (const kw of ["*CLOAD", "*DLOAD"]) if (cards.slice(0, k + 1).some((x) => x.loads.includes(kw))) L.push(`${kw}, OP=NEW`);
		L.push(...cd.loads);
	};
	const glob = nodeCs.size ? ", GLOBAL=YES" : "";
	cards.forEach((cd, k) => {
		if (dyn) L.push(`*STEP${hyper ? ", NLGEOM" : ""}, INC=${dyn.increments + 100}`, c.dynamic.scheme === "explicit" ? "*DYNAMIC, EXPLICIT, DIRECT" : "*DYNAMIC, DIRECT", `${fmt$1(dyn.dt)}, ${fmt$1(c.dynamic.duration)}`);
		else if (nl || contact || hyper) {
			const n = nl?.increments ?? 10, inc = 1 / n;
			L.push(`*STEP${nl?.geometry || nl?.plasticity || hyper ? ", NLGEOM" : ""}, INC=${Math.max(200, 20 * n)}`, "*STATIC", `${fmt$1(inc)}, 1., ${fmt$1(nl?.incMin ?? inc * 1e-4)}, ${fmt$1(nl?.incMax ?? inc)}`);
		} else if (c.analysis === "static") L.push("*STEP", "*STATIC", ...nSteps > 1 ? ["1., 1., 1e-05, 1."] : []);
		else if (c.analysis === "modal") L.push("*STEP", "*FREQUENCY", String(c.modes));
		else if (c.analysis === "buckling") L.push("*STEP", "*BUCKLE", String(c.modes));
		else L.push("*STEP", "*HEAT TRANSFER, STEADY STATE");
		cardsOf(cd, k);
		const outStart = L.length;
		if (thermal) L.push("*NODE FILE", "NT");
		else if (dyn) {
			const f = `, FREQUENCY=${dyn.frequency}`;
			const o2 = plies && shellLayerCount(c) > 1 ? ", OUTPUT=2D" : "";
			L.push(`*NODE FILE${f}${o2}`, "U", `*EL FILE${f}${o2}`, c.nonlinear?.plasticity ? "S, PEEQ" : "S");
			dofSets.forEach((sets, k) => {
				if (sets.length) L.push(`*NODE PRINT, NSET=N_R${"XYZ"[k]}, TOTALS=ONLY${f}${glob}`, "RF");
			});
		} else {
			const o2 = plies && shellLayerCount(c) > 1 ? ", OUTPUT=2D" : "";
			L.push(`*NODE FILE${o2}`, "U");
			if (c.analysis === "static") L.push(`*EL FILE${o2}`, nl?.plasticity || nl?.creep ? "S, PEEQ" : "S");
			if (c.analysis === "static") dofSets.forEach((sets, k) => {
				if (sets.length) L.push(`*NODE PRINT, NSET=N_R${"XYZ"[k]}, TOTALS=ONLY${glob}`, "RF");
			});
			if (c.analysis === "static") {
				for (const ld of c.loads) if (ld.kind === "fixed" || ld.kind === "displacement") L.push(`*NODE PRINT, NSET=N_${ld.group}, ${ld.kind === "displacement" && ld.csys ? "GLOBAL=YES" : `TOTALS=ONLY${glob}`}`, "RF");
			}
		}
		L.push("*END STEP");
		if (nl?.creep && k === cards.length - 1) {
			const cr = nl.creep;
			const out = L.slice(outStart, -1);
			L.push(`*STEP${nl.geometry ? ", NLGEOM" : ""}, INC=${Math.max(1e3, Math.ceil(2 * cr.time / cr.dtMax))}`, `*VISCO, CETOL=${fmt$1(cr.cetol)}`, `${fmt$1(cr.dt0)}, ${fmt$1(cr.time)}, ${fmt$1(cr.dtMin)}, ${fmt$1(cr.dtMax)}`, ...out, "*END STEP");
		}
	});
	if (c.analysis === "static" && !c.loads.some((l) => l.kind === "fixed" || l.kind === "displacement" || l.kind === "spring")) warnings.push("Sem apoios: o modelo pode ter movimento de corpo rígido");
	return {
		inp: L.join("\n") + "\n",
		nodes: used.size,
		elements: elems.length,
		groupArea,
		groupLength,
		supportLoad: cards[cards.length - 1].supportLoad,
		...nSteps > 1 ? { stepSupport: cards.map((x) => x.supportLoad) } : {},
		warnings: [...new Set(warnings)],
		dynamic: dyn
	};
}
// src/sim/meshview.ts
function meshPreview(c, m) {
	const shell = !!c.shell;
	const quality = meshQuality(m, c.bodies, shell);
	const ext = exteriorSurface(m, c.bodies, shell);
	const { perElement, perElementAr, ...report } = quality;
	const mm = (x) => Math.round(x * 1e4) / 1e4, q3 = (x) => Math.round(x * 1e3) / 1e3;
	const positions = [], triangles = [], edges = [], sj = [], aspect = [];
	for (const f of ext.faces) {
		const base = positions.length / 3;
		const q = q3(perElement[f.element]), a = q3(perElementAr[f.element]);
		for (const n of f.corners) {
			const p = m.nodes.get(n);
			positions.push(mm(p[0]), mm(p[1]), mm(p[2]));
			sj.push(q);
			aspect.push(a);
		}
		const k = f.corners.length;
		if (shell) triangles.push(base, base + 1, base + 2);
		else if (k === 3) triangles.push(base, base + 2, base + 1);
		else triangles.push(base, base + 3, base + 2, base, base + 2, base + 1);
		for (let i = 0; i < k; i++) edges.push(base + i, base + (i + 1) % k);
	}
	const view = {
		fields: [{
			name: "Jacobiano escalado",
			unit: ""
		}, {
			name: "Razão de aspeto",
			unit: ""
		}],
		modes: [],
		layers: [{
			name: "Malha",
			visible: true,
			positions,
			triangles,
			values: [sj, aspect],
			edges
		}]
	};
	const types = Object.entries(quality.types).map(([k, n]) => `${n} ${{
		hex8: "hexaedros de 8 nós",
		hex20: "hexaedros de 20 nós",
		tet4: "tetraedros de 4 nós",
		tet10: "tetraedros de 10 nós",
		tri3: "triângulos de 3 nós",
		tri6: "triângulos de 6 nós"
	}[k] ?? k}`).join(" + ");
	const summary = [["Malha", `${quality.nodes} nós · ${types}`], shell ? ["Área da malha", `${quality.volume.toPrecision(6)} mm² · espessura ${c.shell.thickness} mm`] : ["Volume da malha", `${quality.volume.toPrecision(6)} mm³`]];
	const flagged = quality.metrics.reduce((s, q) => s + q.fail.reduce((a, b) => a + b, 0), 0);
	summary.push(["Verificação", quality.ok ? flagged ? `${pl(flagged, "assinalamento", "assinalamentos")} — ver a qualidade` : "todos os elementos dentro dos limites" : "elementos inválidos (jacobiano ≤ 0)"]);
	return {
		quality: report,
		view,
		summary
	};
}
// src/sim/result.ts
/** Resultado FEM como uma camada única (superfície exterior da malha). */
function femView(r) {
	return {
		fields: r.fields.map((f) => ({
			name: f.name,
			unit: f.unit,
			...f.reverse ? { reverse: true } : {}
		})),
		modes: r.displacements.map((d) => d.label),
		layers: [{
			name: "Peça",
			visible: true,
			positions: r.positions,
			triangles: r.triangles,
			values: r.fields.map((f) => f.values),
			displacements: r.displacements.map((d) => d.values)
		}]
	};
}
// src/sim/convergence.ts
/**
* GCI de três soluções `f` (fina → grossa) com números de células/elementos `n` (fina → grossa).
* `Fs` = 1,25 (fator de segurança recomendado para três malhas).
*/
function gci(n, f, dim = 3, Fs = 1.25) {
	const h = n.map((x) => (1 / x) ** (1 / dim));
	const r21 = h[1] / h[0], r32 = h[2] / h[1];
	const [f1, f2, f3] = f;
	const e21 = f2 - f1, e32 = f3 - f2;
	const notes = [];
	const invalid = (why) => ({
		r21,
		r32,
		p: NaN,
		extrapolated: NaN,
		ea21: NaN,
		eext21: NaN,
		gciFine: NaN,
		asymptotic: NaN,
		behaviour: "invalid",
		notes: [...notes, why]
	});
	if (![...n, ...f].every(Number.isFinite) || !n.every((x) => x > 0)) return invalid("Valores ou números de células não finitos: sem GCI");
	if (!(r21 > 1 && r32 > 1)) return invalid(`As malhas não estão refinadas por ordem (razões ${r21.toFixed(3)} / ${r32.toFixed(3)}; têm de ser > 1): sem GCI`);
	if (r21 < 1.3 || r32 < 1.3) notes.push(`Razões de refinamento ${r21.toFixed(2)} / ${r32.toFixed(2)} abaixo de 1,3 (recomendado ≥ 1,3)`);
	if (e21 === 0 || Math.abs(e21) <= 1e-12 * Math.max(Math.abs(f1), 1e-300)) return {
		r21,
		r32,
		p: NaN,
		extrapolated: f1,
		ea21: 0,
		eext21: 0,
		gciFine: 0,
		asymptotic: NaN,
		behaviour: "converged",
		notes: [...notes, "As duas malhas mais finas dão o mesmo valor"]
	};
	if (f1 === 0) return invalid("Valor nulo na malha fina: os erros relativos não estão definidos (use outra grandeza): sem GCI");
	const R = e21 / e32;
	const behaviour = !Number.isFinite(R) ? "divergent" : R < 0 ? "oscillatory" : R > 1 ? "divergent" : "monotonic";
	const s = Math.sign(e32 / e21);
	let p = Math.abs(Math.log(Math.abs(e32 / e21))) / Math.log(r21);
	for (let it = 0; it < 200; it++) {
		const q = Math.log((r21 ** p - s) / (r32 ** p - s));
		const next = Math.abs(Math.log(Math.abs(e32 / e21)) + q) / Math.log(r21);
		if (!Number.isFinite(next)) break;
		if (Math.abs(next - p) < 1e-12) {
			p = next;
			break;
		}
		p = next;
	}
	if (!Number.isFinite(p) || !(p > 0)) return invalid("Ordem aparente indefinida (a iteração não converge): sem GCI");
	const rp = r21 ** p;
	const extrapolated = (rp * f1 - f2) / (rp - 1);
	const ea21 = Math.abs((f1 - f2) / f1);
	const eext21 = extrapolated === 0 ? NaN : Math.abs((extrapolated - f1) / extrapolated);
	if (extrapolated === 0) notes.push("Valor extrapolado nulo: o erro relativo extrapolado não está definido");
	const gciFine = Fs * ea21 / (rp - 1);
	const asymptotic = Fs * Math.abs((f2 - f3) / f2) / (r32 ** p - 1) / (rp * gciFine);
	if (behaviour === "oscillatory") notes.push("Convergência oscilatória: o GCI é apenas indicativo");
	if (behaviour === "divergent") notes.push("As soluções afastam-se ao refinar: a malha não está na gama assintótica (singularidade, malha demasiado grossa ou erro de modelação)");
	if (behaviour === "monotonic" && Math.abs(asymptotic - 1) > .1) notes.push(`Fora da gama assintótica (razão ${asymptotic.toFixed(2)}; esperado ≈ 1)`);
	if (p > 6 || p < .5) notes.push(`Ordem aparente ${p.toFixed(2)} pouco plausível para o método (esperado ≈ 1–2 em CFD, 2–3 em tetraedros quadráticos)`);
	return {
		r21,
		r32,
		p,
		extrapolated,
		ea21,
		eext21,
		gciFine,
		asymptotic,
		behaviour,
		notes
	};
}
/** As diferenças entre malhas consecutivas mantêm o sinal (sem oscilação) — valores pela ordem do refinamento. */
function isMonotonic(values) {
	const d = values.slice(1).map((v, i) => v - values[i]).filter((x) => Math.abs(x) > 1e-12 * Math.max(1, ...values.map(Math.abs)));
	return d.every((x) => Math.sign(x) === Math.sign(d[0]));
}
/** Junta as métricas das três malhas (fina → grossa) num relatório de convergência. */
function convergenceReport(ratio, meshes) {
	const [a, b, c] = meshes;
	const rows = [];
	for (const m of a.metrics) {
		const v2 = b.metrics.find((x) => x.key === m.key)?.value, v3 = c.metrics.find((x) => x.key === m.key)?.value;
		if (v2 === void 0 || v3 === void 0 || ![
			m.value,
			v2,
			v3
		].every(Number.isFinite)) continue;
		rows.push({
			key: m.key,
			label: m.label,
			unit: m.unit,
			values: [
				m.value,
				v2,
				v3
			],
			gci: gci([
				a.cells,
				b.cells,
				c.cells
			], [
				m.value,
				v2,
				v3
			])
		});
	}
	return {
		ratio,
		meshes: meshes.map((m) => ({
			cells: m.cells,
			size: m.size
		})),
		rows,
		hypotheses: [
			"Incerteza numérica da discretização pelo GCI (Celik et al., J. Fluids Eng. 130, 2008; ASME V&V 20-2009), Fs = 1,25, três malhas refinadas de forma sistemática",
			"h = (1/N)^(1/3) com N células/elementos (domínio igual nas três malhas)",
			"Não inclui erros de modelação (condições de fronteira, material, turbulência) nem de convergência iterativa",
			"Máximos locais junto a singularidades geométricas (cantos vivos, cargas pontuais) não convergem: use valores afastados das singularidades"
		]
	};
}
// src/sim/xfoil.ts
const num$1 = (x, what, lo, hi) => {
	const v = Number(x);
	if (!Number.isFinite(v) || v < lo || v > hi) throw new Error(`${what}: valor inválido (${String(x)}; entre ${lo} e ${hi})`);
	return v;
};
/** Pedido validado (limites físicos e de tamanho); deita fora tudo o que não é número ou código NACA. */
function checkXfoilRequest(r) {
	const a = r?.airfoil;
	let airfoil;
	if (a && typeof a.naca === "string") {
		if (!/^\d{4,5}$/.test(a.naca)) throw new Error("Código NACA inválido (4 ou 5 dígitos)");
		airfoil = { naca: a.naca };
	} else if (a && Array.isArray(a.coords)) {
		const coords = a.coords.map((p, i) => {
			if (!Array.isArray(p) || p.length < 2) throw new Error(`Coordenada ${i + 1} inválida`);
			return [num$1(p[0], "x/c", -.1, 1.1), num$1(p[1], "y/c", -.5, .5)];
		});
		if (coords.length < 20 || coords.length > 1e3) throw new Error("O perfil precisa de 20 a 1000 pontos");
		airfoil = {
			name: String(a.name ?? "Perfil").replace(/[^\w .+-]/g, "").slice(0, 40) || "Perfil",
			coords
		};
	} else throw new Error("Perfil em falta (código NACA ou coordenadas)");
	const al = r.alpha ?? {};
	const from = num$1(al.from, "α inicial", -30, 30), to = num$1(al.to, "α final", -30, 30);
	const step = Math.abs(num$1(al.step, "passo de α", .05, 10));
	if (Math.abs(to - from) / step > 200) throw new Error("Demasiados ângulos (máx. 200)");
	return {
		airfoil,
		re: num$1(r.re, "Reynolds", 1e4, 1e9),
		mach: num$1(r.mach ?? 0, "Mach", 0, .7),
		ncrit: num$1(r.ncrit ?? 9, "Ncrit", 1, 14),
		alpha: {
			from,
			to,
			step
		},
		xtrTop: num$1(r.xtrTop ?? 1, "transição no extradorso", 0, 1),
		xtrBot: num$1(r.xtrBot ?? 1, "transição no intradorso", 0, 1),
		iter: Math.round(num$1(r.iter ?? 150, "iterações", 10, 1e3)),
		panels: Math.round(num$1(r.panels ?? 160, "painéis", 60, 400))
	};
}
/** Ficheiro de coordenadas (formato Selig com nome na primeira linha). */
function airfoilFile(name, coords) {
	return `${name}\n${coords.map(([x, y]) => ` ${x.toFixed(6)}  ${y.toFixed(6)}`).join("\n")}\n`;
}
/**
* Comandos para o XFOIL (stdin). A varredura começa em α = 0 (ou no ângulo mais próximo) e vai para
* cada lado separadamente, com a camada-limite reiniciada, porque o XFOIL converge melhor partindo
* da solução vizinha. Sem gráficos (PLOP G F).
*/
function xfoilCommands(req, polarFile = "polar.txt", airfoilPath = "airfoil.dat") {
	const r = checkXfoilRequest(req);
	const lo = Math.min(r.alpha.from, r.alpha.to), hi = Math.max(r.alpha.from, r.alpha.to), s = r.alpha.step;
	const start = lo > 0 ? lo : hi < 0 ? hi : 0;
	const f = (x) => x.toFixed(3);
	const lines = [
		"PLOP",
		"G F",
		""
	];
	lines.push("naca" in r.airfoil ? `NACA ${r.airfoil.naca}` : `LOAD ${airfoilPath}`);
	lines.push("PPAR", `N ${r.panels}`, "", "");
	lines.push("OPER", "VPAR", `N ${r.ncrit}`, `XTR ${r.xtrTop} ${r.xtrBot}`, "");
	lines.push(`ITER ${r.iter}`, `VISC ${r.re}`, `MACH ${r.mach}`, "PACC", polarFile, "");
	if (hi >= start) lines.push(`ASEQ ${f(start)} ${f(hi)} ${f(s)}`);
	if (lo < start) lines.push("INIT", `ASEQ ${f(start - s)} ${f(lo)} ${f(-s)}`);
	lines.push("PACC", "", "QUIT", "");
	return {
		stdin: lines.join("\n"),
		files: "coords" in r.airfoil ? { [airfoilPath]: airfoilFile(r.airfoil.name, r.airfoil.coords) } : {},
		request: r
	};
}
/**
* Segunda passagem para os ângulos que não convergiram: cada um é aproximado a partir do vizinho
* convergido mais próximo em passos de 0,25° (camada-limite reiniciada), com o dobro das iterações
* e mais 10 painéis.
*/
function xfoilRetryCommands(req, missing, converged, polarFile = "polar2.txt", airfoilPath = "airfoil.dat") {
	const base = xfoilCommands({
		...req,
		iter: Math.min(1e3, (req.iter ?? 150) * 2),
		panels: Math.min(400, (req.panels ?? 160) + 10)
	}, polarFile, airfoilPath);
	const head = base.stdin.split("\n");
	const cut = head.findIndex((l) => l.startsWith("ASEQ") || l === "INIT");
	const lines = head.slice(0, cut);
	const f = (x) => x.toFixed(3);
	missing.forEach((m, k) => {
		const near = converged.length ? converged.reduce((b, a) => Math.abs(a - m) < Math.abs(b - m) ? a : b) : 0;
		const d = m > near ? .25 : -.25;
		if (k > 0) lines.push("INIT");
		lines.push(`ALFA ${f(near)}`);
		if (Math.abs(m - near) > .26) lines.push(`ASEQ ${f(near + d)} ${f(m - d)} ${f(d)}`);
		lines.push(`ALFA ${f(m)}`);
	});
	lines.push("PACC", "", "QUIT", "");
	return {
		stdin: lines.join("\n"),
		files: base.files,
		request: base.request
	};
}
/** Lê a polar do XFOIL (colunas depois da linha de traços), ordenada por α e sem repetidos. */
function parsePolar(text) {
	const lines = text.split(/\r?\n/);
	const i = lines.findIndex((l) => /^\s*-{5,}/.test(l));
	if (i < 0) return [];
	const rows = /* @__PURE__ */ new Map();
	for (const l of lines.slice(i + 1)) {
		const v = l.trim().split(/\s+/).map(Number);
		if (v.length < 7 || v.slice(0, 7).some((x) => !Number.isFinite(x))) continue;
		rows.set(v[0].toFixed(3), {
			alpha: v[0],
			cl: v[1],
			cd: v[2],
			cdp: v[3],
			cm: v[4],
			xtrTop: v[5],
			xtrBot: v[6]
		});
	}
	return [...rows.values()].sort((a, b) => a.alpha - b.alpha);
}
/** Grandezas de projeto da polar: declive e α0 (mínimos quadrados na zona linear), CLmax, CDmin, L/D. */
function polarSummary(polar, req) {
	const missing = [];
	if (req) {
		const lo = Math.min(req.alpha.from, req.alpha.to), hi = Math.max(req.alpha.from, req.alpha.to);
		for (let a = lo; a <= hi + 1e-9; a += Math.abs(req.alpha.step)) if (!polar.some((p) => Math.abs(p.alpha - a) < .001)) missing.push(Math.round(a * 1e3) / 1e3);
	}
	if (!polar.length) return {
		clAlphaDeg: null,
		clAlphaRad: null,
		alpha0: null,
		clMax: null,
		alphaClMax: null,
		cdMin: NaN,
		clAtCdMin: NaN,
		ldMax: NaN,
		alphaLdMax: NaN,
		missing
	};
	const near0 = polar.reduce((b, p) => Math.abs(p.cl) < Math.abs(b.cl) ? p : b);
	const lin = polar.filter((p) => Math.abs(p.alpha - near0.alpha) <= 5);
	let clAlphaDeg = null, alpha0 = null;
	if (lin.length >= 3) {
		const n = lin.length, sx = lin.reduce((s, p) => s + p.alpha, 0), sy = lin.reduce((s, p) => s + p.cl, 0);
		const sxx = lin.reduce((s, p) => s + p.alpha * p.alpha, 0);
		const k = (n * lin.reduce((s, p) => s + p.alpha * p.cl, 0) - sx * sy) / (n * sxx - sx * sx), b = (sy - k * sx) / n;
		clAlphaDeg = k;
		alpha0 = -b / k;
	}
	let iMax = 0;
	polar.forEach((p, i) => {
		if (p.cl > polar[iMax].cl) iMax = i;
	});
	const interior = iMax < polar.length - 1;
	const cdBest = polar.reduce((b, p) => p.cd < b.cd ? p : b);
	const ldBest = polar.reduce((b, p) => p.cl / p.cd > b.cl / b.cd ? p : b);
	return {
		clAlphaDeg,
		clAlphaRad: clAlphaDeg === null ? null : clAlphaDeg * 180 / Math.PI,
		alpha0,
		clMax: interior ? polar[iMax].cl : null,
		alphaClMax: interior ? polar[iMax].alpha : null,
		cdMin: cdBest.cd,
		clAtCdMin: cdBest.cl,
		ldMax: ldBest.cl / ldBest.cd,
		alphaLdMax: ldBest.alpha,
		missing
	};
}
const XFOIL_HYPOTHESES = [
	"Escoamento 2D (perfil de envergadura infinita), subsónico; compressibilidade pela correção de Kármán–Tsien (válida abaixo do Mach crítico).",
	"Camada-limite integral acoplada ao escoamento potencial (método de painéis); transição pelo método e^n com o Ncrit indicado.",
	"Fiável na zona linear e até perto do CLmax; depois da perda (separação extensa) o XFOIL tende a sobrestimar CLmax e subestimar CD — confirmar com dados de túnel ou CFD.",
	"Ângulos que não convergem são omitidos da polar (listados nos avisos).",
	"Para uma asa finita, corrigir o declive pelo alongamento (cálculo «Asa finita») — resultado de apoio ao projeto, não substitui ensaio nem certificação."
];
// tools/cad-runner-proc.ts
const which = (cmd) => {
	const r = spawnSync(process.platform === "win32" ? "where" : "which", [cmd], { encoding: "utf8" });
	return r.status === 0 ? r.stdout.split(/\r?\n/)[0].trim() : null;
};
const FOAM_RC = [
	"/usr/lib/openfoam/openfoam2606/etc/bashrc",
	"/usr/lib/openfoam/openfoam2512/etc/bashrc",
	"/usr/lib/openfoam/openfoam2506/etc/bashrc",
	"/opt/openfoam2606/etc/bashrc",
	"/usr/share/openfoam/etc/bashrc"
];
/**
* Solvers instalados. A procura (where/which + `--version` de cada um) demora ~0,5 s, e a malha ao
* vivo pede-a em cada alteração: fica em cache, refeita por `tools(true)` (`/status`, `--status`).
*/
let cached = null;
function tools(refresh = false) {
	if (refresh || !cached) cached = probeTools();
	return cached;
}
function probeTools() {
	const gmsh = process.env.CAD_GMSH ?? which("gmsh");
	const ccx = process.env.CAD_CCX ?? which("ccx") ?? which("ccx_2.23") ?? which("ccx_2.22");
	const su2 = process.env.CAD_SU2 ?? which("SU2_CFD");
	const home = process.env.HOME ?? "";
	const condaAster = [
		process.env.CONDA_PREFIX && `${process.env.CONDA_PREFIX}/bin/run_aster`,
		`${home}/micromamba/envs/aster/bin/run_aster`,
		`${home}/miniforge3/envs/aster/bin/run_aster`,
		"/opt/mamba/root/envs/aster/bin/run_aster",
		"/opt/conda/envs/aster/bin/run_aster"
	].find((p) => p && existsSync(p));
	const aster = process.env.CAD_ASTER ?? which("run_aster") ?? which("as_run") ?? condaAster ?? null;
	const xfoil = process.env.CAD_XFOIL ?? which("xfoil");
	const radDir = [
		process.env.CAD_RADIOSS_DIR,
		`${home}/OpenCourant`,
		"/opt/OpenCourant"
	].find((p) => p && existsSync(join(p, "exec")));
	const radExe = radDir ? radiossExecutables(radDir) : null;
	const foamDir = process.env.CAD_FOAM_DIR && existsSync(process.env.CAD_FOAM_DIR) ? process.env.CAD_FOAM_DIR : null;
	const foamBin = foamDir ? (() => {
		const pl = join(foamDir, "platforms");
		const t = existsSync(pl) ? readdirSync(pl).find((d) => existsSync(join(pl, d, "bin"))) : void 0;
		return t ? join(pl, t, "bin") : null;
	})() : null;
	const foamDirect = which("simpleFoam");
	const foamRc = process.env.CAD_FOAM_BASHRC ?? FOAM_RC.find((p) => existsSync(p)) ?? null;
	const version = (cmd, args) => {
		if (!cmd) return null;
		const r = process.platform === "win32" && /\.(cmd|bat)$/i.test(cmd) ? spawnSync(`"${cmd}"`, args, {
			encoding: "utf8",
			timeout: 1e4,
			shell: true
		}) : spawnSync(cmd, args, {
			encoding: "utf8",
			timeout: 1e4
		});
		return `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split(/\r?\n/)[0]?.slice(0, 80) ?? "";
	};
	return {
		gmsh: gmsh ? {
			path: gmsh,
			version: version(gmsh, ["--version"])
		} : null,
		calculix: ccx ? {
			path: ccx,
			version: version(ccx, ["-v"])
		} : null,
		openfoam: foamDir && foamBin ? {
			path: foamBin,
			version: foamDir.replace(/.*[\\/]/, ""),
			rc: null,
			dir: foamDir,
			bin: foamBin
		} : foamDirect || foamRc ? {
			path: foamDirect ?? foamRc,
			version: foamRc ? foamRc.replace(/\/etc\/bashrc$/, "") : "no PATH",
			rc: foamRc
		} : null,
		su2: su2 ? {
			path: su2,
			version: "SU2_CFD"
		} : null,
		code_aster: aster ? {
			path: aster,
			version: aster.endsWith("as_run") ? "as_run" : "run_aster"
		} : null,
		xfoil: xfoil ? {
			path: xfoil,
			version: "XFOIL 6.9x",
			preload: process.env.CAD_XFOIL_PRELOAD ?? null
		} : null,
		openradioss: radDir && radExe ? {
			path: radExe.engine,
			version: "OpenCourant",
			dir: radDir,
			...radExe
		} : null
	};
}
/** Executáveis da distribuição do OpenCourant: Starter, Engine (sem MPI, dupla precisão), anim_to_vtk e, se existir, th_to_csv. */
function radiossExecutables(dir) {
	const ex = readdirSync(join(dir, "exec"));
	const pick = (re) => {
		const f = ex.filter((x) => re.test(x) && !/_sp(\.exe)?$|ompi|impi|msmpi/.test(x)).sort((a, b) => a.length - b.length)[0];
		return f ? join(dir, "exec", f) : null;
	};
	const starter = pick(/^starter_/), engine = pick(/^engine_/), animToVtk = pick(/^anim_to_vtk/);
	const thToCsv = pick(/^th_to_csv/) ?? void 0;
	return starter && engine && animToVtk ? {
		starter,
		engine,
		animToVtk,
		...thToCsv ? { thToCsv } : {}
	} : null;
}
/** Ambiente do processo com variáveis extra; `PATH` junta-se ao existente (no Windows a chave é "Path"). */
function withEnv(extra) {
	const env = { ...process.env };
	if (!extra) return env;
	const { PATH_PREPEND, ...rest } = extra;
	Object.assign(env, rest);
	if (PATH_PREPEND) {
		const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
		env[key] = `${PATH_PREPEND}${process.platform === "win32" ? ";" : ":"}${env[key] ?? ""}`;
	}
	return env;
}
const jobState = { current: null };
/** Mata o processo e os filhos: no Windows o `shell:true` mete um cmd.exe pelo meio, daí `taskkill /T`. */
function killTree(p) {
	if (p.exitCode !== null || p.pid === void 0) return;
	if (process.platform === "win32") spawnSync("taskkill", [
		"/PID",
		String(p.pid),
		"/T",
		"/F"
	], { stdio: "ignore" });
	else p.kill("SIGKILL");
}
/** Cancela o job em curso (Parar no browser ou pedido fechado); devolve se havia algo a cancelar. */
function cancelJob(reason) {
	if (!jobState.current) return false;
	jobState.current.cancelled ??= reason;
	if (jobState.current.child) killTree(jobState.current.child);
	return true;
}
var CancelledError = class extends Error {};
var TimeoutError = class extends Error {};
/**
* O agente corre em segundo plano; no Windows, enquanto o browser desenha, o agendador deixa o solver
* quase parado (medido: CalculiX a 0,1 núcleo com 2/3 da máquina livre). Acima do normal resolve;
* noutros sistemas subir prioridade exige privilégios e falha sem consequência.
*/
function raisePriority(pid) {
	if (pid === void 0) return;
	try {
		setPriority(pid, constants.priority.PRIORITY_ABOVE_NORMAL);
	} catch {}
}
function run(cmd, args, cwd, logFile, log, env, opts = {}) {
	return new Promise((ok, fail) => {
		if (jobState.current?.cancelled) {
			fail(new CancelledError(jobState.current.cancelled));
			return;
		}
		log(`$ ${[cmd, ...args].join(" ")}`);
		const out = [];
		const script = process.platform === "win32" && /\.(cmd|bat)$/i.test(cmd);
		if (script && args.some((a) => /["&|<>^%]/.test(a))) {
			fail(/* @__PURE__ */ new Error(`Argumento inválido para ${cmd}`));
			return;
		}
		const p = script ? spawn(`"${cmd}"`, args.map((a) => `"${a}"`), {
			cwd,
			env: withEnv(env),
			shell: true
		}) : spawn(cmd, args, {
			cwd,
			env: withEnv(env)
		});
		raisePriority(p.pid);
		const job = jobState.current;
		if (job) job.child = p;
		const take = (b) => {
			const s = b.toString();
			out.push(s);
			if (job) job.tail = (job.tail + s).slice(-2e4);
		};
		p.stdout.on("data", take);
		p.stderr.on("data", take);
		let timedOut = false;
		const limit = opts.timeoutSec ?? job?.solveTimeout;
		const timer = limit ? setTimeout(() => {
			timedOut = true;
			killTree(p);
		}, limit * 1e3) : void 0;
		p.on("error", (e) => {
			clearTimeout(timer);
			fail(/* @__PURE__ */ new Error(`${cmd}: ${e.message}`));
		});
		p.on("close", (code) => {
			clearTimeout(timer);
			if (job?.child === p) job.child = void 0;
			try {
				writeFileSync(join(cwd, logFile), out.join(""));
			} catch {}
			if (job?.cancelled) fail(new CancelledError(job.cancelled));
			else if (timedOut) fail(new TimeoutError(`${cmd.split(/[\\/]/).pop()} não terminou em ${limit} s`));
			else if (code === 0) ok();
			else fail(/* @__PURE__ */ new Error(`${cmd} terminou com o código ${code}:\n${out.join("").split(/\r?\n/).slice(-15).join("\n")}`));
		});
	});
}
/**
* Comandos do OpenFOAM: com o ambiente já carregado (WM_PROJECT_DIR) correm diretamente; senão,
* pelo bashrc da instalação (os executáveis precisam do ambiente para encontrar o diretório etc).
*/
function foam(cmd, args, cwd, log) {
	const t = tools().openfoam;
	if (!t) throw new Error("OpenFOAM não encontrado (instale a versão openfoam.com ou defina CAD_FOAM_BASHRC)");
	if ("dir" in t && t.dir) {
		const version = t.dir.replace(/.*[\\/]OpenFOAM-/, "");
		return run(join(t.bin, `${cmd}.exe`), args, cwd, `log.${cmd}`, log, {
			WM_PROJECT: "OpenFOAM",
			WM_PROJECT_VERSION: version,
			WM_PROJECT_DIR: t.dir,
			FOAM_SIGFPE: "1",
			PATH_PREPEND: t.bin
		});
	}
	if (process.env.WM_PROJECT_DIR || !t.rc) return run(cmd, args, cwd, `log.${cmd}`, log);
	const quoted = [cmd, ...args].map((a) => `'${a.replace(/'/g, "")}'`).join(" ");
	return run("bash", ["-c", `. '${t.rc}' >/dev/null 2>&1; exec ${quoted}`], cwd, `log.${cmd}`, log);
}
/**
* Apaga uma pasta temporária sem derrubar o agente: no Windows um solver acabado de matar (ou o antivírus)
* ainda pode segurar ficheiros por instantes, daí as novas tentativas. Devolve se apagou.
*/
function safeRm(dir, rm = rmSync) {
	try {
		rm(dir, {
			recursive: true,
			force: true,
			maxRetries: 5,
			retryDelay: 200
		});
		return true;
	} catch {
		return false;
	}
}
/** Apaga pastas de jobs antigos (cad-run-*, cad-xfoil-*) deixadas por um agente que não fechou bem; devolve as apagadas. */
function sweepStale(root = tmpdir(), maxAgeMs = 36e5, now = Date.now()) {
	const gone = [];
	let names;
	try {
		names = readdirSync(root);
	} catch {
		return gone;
	}
	for (const name of names) {
		if (!/^cad-(run|xfoil)-/.test(name)) continue;
		const p = join(root, name);
		try {
			if (!statSync(p).isDirectory() || now - statSync(p).mtimeMs < maxAgeMs) continue;
		} catch {
			continue;
		}
		if (safeRm(p)) gone.push(p);
	}
	return gone;
}
const tail = (p, n = 25) => existsSync(p) ? readFileSync(p, "utf8").split(/\r?\n/).slice(-n).join("\n") : "";
// src/sim/gmsh.ts
const list = (tags) => `{${tags.join(", ")}}`;
/**
* Piso do tamanho mínimo: 1e-4 da diagonal (com MeshSizeMin ≈ 0 a curvatura refina sem limite em
* arestas minúsculas), mas nunca acima do tamanho global nem dos tamanhos locais pedidos.
*/
function minSizeFloor(c) {
	const d = Math.hypot(...c.bbox.max.map((x, i) => x - c.bbox.min[i]));
	const cap = Math.min(c.mesh.size, ...c.mesh.local.map((l) => l.size));
	return Math.min(cap, Math.max(c.mesh.minSize, 1e-4 * d));
}
const healLines = [
	`Geometry.Tolerance = 1e-6;`,
	`Geometry.OCCFixDegenerated = 1;`,
	`Geometry.OCCFixSmallEdges = 1;`,
	`Geometry.OCCFixSmallFaces = 1;`,
	`Geometry.OCCSewFaces = 1;`
];
function femGeo(c, o = {}) {
	const hex = c.mesh.element === "hex";
	const order = o.preview ? 1 : c.mesh.order;
	const vtHO = order === 2 && !c.shell && compoundLines(c).length > 0;
	const out = [
		`// Gerado pelo CAD protótipo — ${safeText(c.title)}`,
		`// Unidades: mm. Elementos ${c.shell ? `de casca (triângulos, espessura ${c.shell.thickness} mm)` : hex ? c.mesh.hexMethod === "subdivision" ? "hexaédricos (subdivisão)" : "hexaédricos estruturados" : "tetraédricos"} de ordem ${order}${o.preview ? " (pré-visualização)" : ""}.`,
		`SetFactory("OpenCASCADE");`,
		...o.heal ? healLines : [],
		`Merge "model.brep";`
	];
	if (c.shell) out.push(`Physical Surface("SHELL") = Surface{:};`);
	else if (c.bodies?.length) c.bodies.forEach((b, k) => out.push(`Physical Volume("${safeName(b.group)}") = {${k + 1}};`));
	else out.push(`Physical Volume("SOLID") = Volume{:};`);
	for (const [name, tags] of Object.entries(c.groups)) out.push(`Physical Surface("${safeName(name)}") = ${list(tags)};`);
	for (const [name, tags] of Object.entries(c.edgeGroups ?? {})) out.push(`Physical Curve("${safeName(name)}") = ${list(tags)};`);
	out.push(`Mesh.MeshSizeMax = ${c.mesh.size};`, `Mesh.MeshSizeMin = ${minSizeFloor(c)};`, `Mesh.MeshSizeFromCurvature = ${c.mesh.curvature};`, `Mesh.ElementOrder = ${order};`, `Mesh.HighOrderOptimize = ${order === 2 && !hex && !vtHO && o.optimizeHO !== false ? 1 : 0};`, ...vtHO ? [`Mesh.SecondOrderLinear = 1;`] : [], `Mesh.Optimize = 1;`, `Mesh.Algorithm3D = ${o.algorithm3D ?? 1};`, `Mesh.MshFileVersion = 4.1;`, `Mesh.Binary = ${o.preview ? 1 : 0};`, `Mesh.SaveAll = 0;`);
	for (const l of c.mesh.local) out.push(`MeshSize{ PointsOf{ Surface${list(c.groups[l.group])}; } } = ${l.size};`);
	out.push(...meshControls(c, order), ...compoundLines(c));
	if (c.mesh.background) out.push(`Merge "bgm.pos";`, `Background Mesh View[0];`);
	return out.join("\n") + "\n";
}
/**
* Topologia virtual: cada grupo é malhado como uma entidade (Gmsh: Compound, reparametrização
* discreta). As tags e os grupos físicos das faces originais ficam; os triângulos do grupo podem
* passar de uma sub-face para outra, por isso as condições têm de cobrir o grupo inteiro.
*/
function compoundLines(c) {
	const cp = c.mesh.compound;
	const ints = (gs) => (gs ?? []).map((g) => g.filter((t) => Number.isInteger(t) && t > 0));
	return [...ints(cp?.surfaces).filter((g) => g.length).map((g) => `Compound Surface${list(g)};`), ...ints(cp?.curves).filter((g) => g.length > 1).map((g) => `Compound Curve${list(g)};`)];
}
/**
* Controlos manuais da malha (ao estilo do pré-processador do Femap): seeds nas arestas (n.º de
* elementos e distribuição), superfícies e volumes mapeados (transfinitos) e o tipo de elemento.
*/
function meshControls(c, order = c.mesh.order) {
	const m = c.mesh, out = [];
	const hex = m.element === "hex";
	for (const cv of m.curves ?? []) {
		const dist = cv.progression && Math.abs(cv.progression - 1) > 1e-9 ? ` Using Progression ${cv.progression}` : cv.bump && Math.abs(cv.bump - 1) > 1e-9 ? ` Using Bump ${cv.bump}` : "";
		out.push(`Transfinite Curve{${cv.tag}} = ${cv.n + 1}${dist};`);
	}
	if (m.surfaces?.length) {
		out.push(`Transfinite Surface${list(m.surfaces)};`);
		if (hex) out.push(`Recombine Surface${list(m.surfaces)};`);
	}
	if (m.volumes?.length) out.push(`Transfinite Volume${list(m.volumes)};`);
	if (hex) {
		if (order === 2) out.push(`Mesh.SecondOrderIncomplete = 1;`);
		if (m.hexMethod === "subdivision") out.push(`Mesh.SubdivisionAlgorithm = 2;`);
	}
	return out;
}
/**
* Malha de volume de fluido para o SU2. Interno: o próprio corpo. Externo: caixa do domínio menos o
* corpo; as faces da caixa ficam "farfield" e as do corpo "body" (identificadas pela caixa envolvente).
*/
function su2Geo(c, o = {}) {
	const out = [
		`// Gerado pelo CAD protótipo — ${safeText(c.title)} (SU2)`,
		`SetFactory("OpenCASCADE");`,
		`Merge "model.brep";`
	];
	const s = c.mesh.size;
	if (c.regime === "internal") {
		out.push(`Physical Volume("fluid") = Volume{:};`);
		for (const [name, tags] of Object.entries(c.groups)) out.push(`Physical Surface("${safeName(name)}") = ${list(tags)};`);
	} else {
		const d = c.domain;
		const e = .001 * Math.max(...d.max.map((x, i) => x - d.min[i]));
		out.push(`box = newv; Box(box) = {${d.min.join(", ")}, ${d.max.map((x, i) => x - d.min[i]).join(", ")}};`, `fluid() = BooleanDifference{ Volume{box}; Delete; }{ Volume{1}; Delete; };`, `inner() = Surface In BoundingBox{${d.min.map((x) => x + e).join(", ")}, ${d.max.map((x) => x - e).join(", ")}};`, `far() = Surface{:};`, `far() -= inner();`, `Physical Volume("fluid") = fluid();`, `Physical Surface("body") = inner();`, `Physical Surface("farfield") = far();`);
	}
	out.push(`Mesh.ScalingFactor = 0.001;`, `Mesh.MeshSizeMax = ${s};`, `Mesh.MeshSizeMin = ${s / 10};`, `Mesh.MeshSizeFromCurvature = 12;`, `Mesh.Algorithm3D = ${o.algorithm3D ?? 1};`, `Mesh.ElementOrder = 1;`, `Mesh.SaveAll = 0;`);
	return out.join("\n") + "\n";
}
// src/sim/mshedit.ts
/** Nós de canto por tipo Gmsh (os de meio de lado não contam para a ligação entre elementos). */
const CORNERS = {
	1: 2,
	8: 2,
	2: 3,
	9: 3,
	3: 4,
	16: 4,
	4: 4,
	11: 4,
	5: 8,
	17: 8,
	6: 6,
	18: 6,
	7: 5,
	19: 5,
	15: 1
};
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const fmt = (p) => `(${p.map((v) => +v.toFixed(4)).join(", ")})`;
function elements(blocks) {
	const out = [];
	for (const b of blocks) {
		const per = NODES_PER[b.type];
		for (let k = 0; k < b.conn.length / per; k++) out.push({
			block: b,
			k,
			nodes: b.conn.slice(k * per, (k + 1) * per)
		});
	}
	return out;
}
/** Aplica as edições pela ordem dada; devolve uma malha nova (a original fica intacta) e notas. */
function applyMeshEdits(m, edits) {
	if (!edits.length) return {
		msh: m,
		notes: []
	};
	const nodes = new Map([...m.nodes].map(([t, p]) => [t, [
		p[0],
		p[1],
		p[2]
	]]));
	const top = Math.max(...m.blocks.map((b) => b.dim));
	if (!(top >= 2)) throw new Error("Edição da malha: a malha não tem elementos de volume nem de casca");
	const lo = [
		Infinity,
		Infinity,
		Infinity
	], hi = [
		-Infinity,
		-Infinity,
		-Infinity
	];
	for (const p of nodes.values()) for (let i = 0; i < 3; i++) {
		lo[i] = Math.min(lo[i], p[i]);
		hi[i] = Math.max(hi[i], p[i]);
	}
	const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;
	const tol = .02 * diag;
	const dead = /* @__PURE__ */ new Set();
	const bi = new Map(m.blocks.map((b, i) => [b, i]));
	const id = (e) => `${bi.get(e.block)}:${e.k}`;
	const tops = elements(m.blocks.filter((b) => b.dim === top));
	const centre = (e) => {
		const c = e.nodes.slice(0, CORNERS[e.block.type]).map((n) => nodes.get(n));
		return [
			0,
			1,
			2
		].map((i) => c.reduce((s, p) => s + p[i], 0) / c.length);
	};
	const notes = [];
	edits.forEach((ed, i) => {
		const name = `Edição ${i + 1}`;
		if (ed.kind === "move") {
			let best = -1, bd = Infinity;
			for (const [t, p] of nodes) {
				const d = dist(p, ed.at);
				if (d < bd) {
					bd = d;
					best = t;
				}
			}
			if (bd > tol) throw new Error(`${name}: não há nenhum nó perto de ${fmt(ed.at)} (o mais próximo está a ${+bd.toFixed(4)} mm)`);
			const old = nodes.get(best);
			nodes.set(best, [...ed.to]);
			for (const e of tops) {
				if (dead.has(id(e)) || !e.nodes.includes(best)) continue;
				const P = e.nodes.slice(0, CORNERS[e.block.type]).map((n) => nodes.get(n));
				const st = SOLIDS[e.block.type];
				if (!(st ? elementQuality(st.kind, P).sj > 0 : triangleQuality(P.slice(0, 3)).area > 1e-12 * diag * diag)) {
					nodes.set(best, old);
					throw new Error(`${name}: mover o nó ${best} para ${fmt(ed.to)} inverte ou degenera um elemento`);
				}
			}
			notes.push(`nó ${best} movido de ${fmt(old)} para ${fmt(ed.to)}`);
		} else {
			const live = tops.filter((e) => !dead.has(id(e)));
			let hit;
			if (ed.radius && ed.radius > 0) hit = live.filter((e) => dist(centre(e), ed.at) <= ed.radius);
			else {
				let best, bd = Infinity;
				for (const e of live) {
					const d = dist(centre(e), ed.at);
					if (d < bd) {
						bd = d;
						best = e;
					}
				}
				const reach = best ? Math.max(...best.nodes.slice(0, CORNERS[best.block.type]).map((n) => dist(nodes.get(n), centre(best)))) : 0;
				hit = best && bd <= reach ? [best] : [];
			}
			if (!hit.length) throw new Error(`${name}: não há nenhum elemento em ${fmt(ed.at)}${ed.radius ? ` (raio ${ed.radius} mm)` : ""}`);
			hit.forEach((e) => dead.add(id(e)));
			notes.push(`${pl(hit.length, "elemento apagado", "elementos apagados")} em ${fmt(ed.at)}`);
		}
	});
	if (dead.size === tops.length) throw new Error("Edição da malha: as edições apagam todos os elementos");
	const owners = /* @__PURE__ */ new Map();
	for (const e of tops) {
		if (dead.has(id(e))) continue;
		for (const n of e.nodes.slice(0, CORNERS[e.block.type])) {
			let s = owners.get(n);
			if (!s) owners.set(n, s = /* @__PURE__ */ new Set());
			s.add(id(e));
		}
	}
	const keep = (e) => {
		if (e.block.dim === top) return !dead.has(id(e));
		if (!dead.size) return true;
		const sets = e.nodes.slice(0, CORNERS[e.block.type]).map((n) => owners.get(n));
		if (sets.some((s) => !s)) return false;
		const [first, ...rest] = sets;
		for (const x of first) if (rest.every((s) => s.has(x))) return true;
		return false;
	};
	let dropped = 0;
	const blocks = [];
	for (const b of m.blocks) {
		const conn = [], tags = [];
		for (const e of elements([b])) if (keep(e)) {
			conn.push(...e.nodes);
			tags.push(b.tags[e.k]);
		} else if (b.dim < top) dropped++;
		if (tags.length) blocks.push({
			...b,
			conn,
			tags
		});
	}
	if (dropped) notes.push(`${pl(dropped, "elemento de fronteira retirado", "elementos de fronteira retirados")} dos grupos por deixarem de ser fronteira`);
	const used = /* @__PURE__ */ new Set();
	for (const b of blocks) b.conn.forEach((n) => used.add(n));
	for (const t of [...nodes.keys()]) if (!used.has(t)) nodes.delete(t);
	return {
		msh: {
			...m,
			nodes,
			blocks
		},
		notes
	};
}
// src/sim/radioss.ts
const I = (x) => String(Math.round(x)).padStart(10);
const F = (x) => {
	return (Number.isInteger(x) && Math.abs(x) < 0x38d7ea4c68000 ? String(x) : x.toPrecision(12).replace(/\.?0+(e|$)/, "$1")).padStart(20);
};
const title = (s) => safeAscii(s, 80);
/** Lista de tags em linhas de 10 inteiros (formato de /GRNOD/NODE). */
const ids = (list) => {
	const out = [];
	for (let k = 0; k < list.length; k += 10) out.push(list.slice(k, k + 10).map(I).join(""));
	return out;
};
function radiossDeck(c, m) {
	if (c.solidLaminate) throw new Error("OpenRadioss: o laminado sólido ainda não está neste adaptador (use o CalculiX)");
	if (c.analysis !== "dynamic" || c.dynamic?.scheme !== "explicit") throw new Error("OpenRadioss: só dinâmica explícita (escolha «Dinâmica transitória» e «Explícita»)");
	if (Object.keys(c.edgeGroups ?? {}).some((g) => !/^T\d+_/.test(g))) throw new Error("OpenRadioss: condições em arestas ainda não estão neste adaptador (escolha faces)");
	const warnings = [];
	const D = c.dynamic;
	const name = "galcad";
	const S = ["#RADIOSS STARTER", `# ${title(c.title)} — gerado pelo GALCAD (unidades: kg, mm, ms; força kN, tensão GPa)`];
	for (const h of c.hypotheses) S.push(`# ${title(h)}`);
	S.push("/BEGIN", name, `${I(2019)}${I(0)}`, `${"kg".padStart(20)}${"mm".padStart(20)}${"ms".padStart(20)}`, `${"kg".padStart(20)}${"mm".padStart(20)}${"ms".padStart(20)}`);
	S.push("/TITLE", title(c.title));
	const bodies = c.bodies?.length ? c.bodies.map((b) => ({
		group: b.group,
		mat: b.material
	})) : [{
		group: "SOLID",
		mat: c.material
	}];
	const plastic = !!c.nonlinear?.plasticity;
	for (const b of bodies) if (hasModels(withoutRadiossLaws(b.mat.models))) warnings.push(`OpenRadioss: as leis avançadas do material ${b.mat.name} (${modelsSummary(withoutRadiossLaws(b.mat.models))}) não são exportadas — usa E = ${b.mat.E} MPa, ν = ${b.mat.nu} e a cedência; para as usar escolha o CalculiX`);
	const curves = [];
	bodies.forEach((b, k) => {
		const m = b.mat, rho = `${F(m.density * 1e-6)}${F(0)}`;
		const fo = m.models?.foam;
		if (fo) {
			const fid = 300 + k;
			let emax = fo.E0, epsMax = fo.rows.at(-1)[0];
			for (let i = 1; i < fo.rows.length; i++) {
				const s = (fo.rows[i][1] - fo.rows[i - 1][1]) / (fo.rows[i][0] - fo.rows[i - 1][0]);
				if (s > emax) {
					emax = s;
					epsMax = fo.rows[i][0];
				}
			}
			const hys = Math.max(1 - (fo.hys ?? 0), 1e-6);
			S.push(`/MAT/FOAM_TAB/${k + 1}`, title(m.name), "#        Init. dens.          Ref. dens.", rho, "#                 E0                  nu               E_max             EPS_max     Itens", `${F(fo.E0 / 1e3)}${F(fo.nu)}${F(emax / 1e3)}${F(epsMax)}${I(0)}`, "#              F_cut   Fsmooth     Nload   Nunload     Iflag               Shape                 Hys", `${F(0)}${I(0)}${I(1)}${I(0)}${I(4)}${F(1)}${F(hys)}`, "#  fct_IDL           Eps_dot_L             Fscale_L", `${I(fid)}${F(0)}${F(1)}`);
			curves.push(`/FUNCT/${fid}`, title(`espuma ${m.name}`), "#                  X                   Y", ...fo.rows.map(([e, s]) => `${F(e)}${F(s / 1e3)}`));
			return;
		}
		if (!plastic) {
			S.push(`/MAT/ELAST/${k + 1}`, title(m.name), "#        Init. dens.          Ref. dens.", rho, "#                  E                  nu", `${F(m.E / 1e3)}${F(m.nu)}`);
			return;
		}
		const jc = m.models?.johnsonCook;
		if (jc) {
			if (jc.m > 0) warnings.push(`OpenRadioss: Johnson-Cook de ${m.name} com m = ${jc.m}: sem ρ·cp no cartão (aquecimento adiabático não modelado), o amolecimento térmico só atua se a temperatura for imposta`);
			S.push(`/MAT/PLAS_JOHNS/${k + 1}`, title(m.name), "#        Init. dens.          Ref. dens.", rho, "#                  E                  nu     Iflag", `${F(m.E / 1e3)}${F(m.nu)}${I(0)}`, "#                  a                   b                   n           EPS_p_max            SIG_max0", `${F(jc.A / 1e3)}${F(jc.B / 1e3)}${F(jc.n)}${F(0)}${F(0)}`, "#                  c           EPS_DOT_0       ICC   Fsmooth               F_cut               Chard", `${F(jc.C)}${F(jc.epsDot0 * .001)}${I(0)}${I(jc.C > 0 ? 1 : 0)}${F(jc.C > 0 ? 10 : 0)}${F(0)}`, "#                  m              T_melt              rhoC_p                 T_r", `${F(jc.m)}${F(jc.Tmelt)}${F(0)}${F(jc.Troom)}`);
			return;
		}
		if (!(m.yield > 0)) throw new Error(`Plasticidade: o material ${m.name} não tem tensão de cedência`);
		if (m.plasticCurve?.length) {
			const fid = 100 + k, pts = m.plasticCurve.map(([sg, ep]) => [ep, sg / 1e3]);
			const last = pts.at(-1);
			pts.push([Math.max(10, last[0] * 10 + 1), last[1]]);
			S.push(`/MAT/PLAS_TAB/${k + 1}`, title(m.name), "#        Init. dens.          Ref. dens.", rho, "#                  E                  Nu           Eps_p_max               Eps_t               Eps_m", `${F(m.E / 1e3)}${F(m.nu)}${F(0)}${F(0)}${F(0)}`, "#  N_funct  F_smooth              C_hard               F_cut               Eps_f        VP", `${I(1)}${I(0)}${F(0)}${F(0)}${F(0)}${I(0)}`, "#  fct_IDp              Fscale   Fct_IDE                Einf                  CE", `${I(0)}${F(0)}${I(0)}${F(0)}${F(0)}`, "#  fct_ID1", I(fid), "#            Fscale1", F(1), "#           EPS_dot1", F(0));
			curves.push(`/FUNCT/${fid}`, `curva plastica ${title(m.name)}`.slice(0, 80), "#                  X                   Y", ...pts.map(([x, y]) => `${F(x)}${F(y)}`));
			return;
		}
		const Et = m.tangent ?? 0, Hp = m.E * Et / (m.E - Et);
		S.push(`/MAT/PLAS_JOHNS/${k + 1}`, title(m.name), "#        Init. dens.          Ref. dens.", rho, "#                  E                  nu     Iflag", `${F(m.E / 1e3)}${F(m.nu)}${I(0)}`, "#                  a                   b                   n           EPS_p_max            SIG_max0", `${F(m.yield / 1e3)}${F(Hp / 1e3)}${F(1)}${F(0)}${F(0)}`, "#                  c           EPS_DOT_0       ICC   Fsmooth               F_cut               Chard", `${F(0)}${F(0)}${I(0)}${I(0)}${F(0)}${F(0)}`, "#                  m              T_melt              rhoC_p                 T_r", `${F(0)}${F(0)}${F(0)}${F(0)}`);
	});
	bodies.forEach((b, k) => {
		const f = b.mat.models?.failure;
		if (!f) return;
		const lbl = `${FAILURE_LABEL[f.type]} (${b.mat.name})`;
		if (!failureExported(f.type)) {
			warnings.push(`OpenRadioss: o critério ${lbl} é de compósitos laminados e não se aplica aos sólidos isotrópicos deste adaptador — fica só guardado`);
			return;
		}
		if (f.type !== "maxStress" && b.mat.models?.foam) warnings.push(`OpenRadioss: o critério ${lbl} acumula dano com a deformação plástica — a espuma (LAW70) não a calcula, só a tensão máxima rompe`);
		else if (f.type !== "maxStress" && !plastic) warnings.push(`OpenRadioss: o critério ${lbl} acumula dano com a deformação plástica — sem plasticidade nunca rompe (ative a plasticidade)`);
		const id = k + 1, so = f.erode ? 1 : 2, r = f.rows[0] ?? [];
		if (f.type === "johnson") S.push(`/FAIL/JOHNSON/${id}`, "#                 D1                  D2                  D3                  D4                  D5", [
			0,
			1,
			2,
			3,
			4
		].map((j) => F(r[j] ?? 0)).join(""), "#         Epsp_dot_0  Ifail_sh  Ifail_so                                    Dadv               Ixfem", `${F((r[5] || 1) * .001)}${I(1)}${I(so)}${"".padStart(20)}${F(0)}${"".padStart(10)}${I(0)}`);
		else if (f.type === "tab") {
			const fid = 200 + k;
			curves.push(`/FUNCT/${fid}`, `rotura ef(eta) ${title(b.mat.name)}`.slice(0, 80), "#                  X                   Y", ...f.rows.map(([eta, ef]) => `${F(eta)}${F(ef)}`));
			S.push(`/FAIL/TAB1/${id}`, "# Ifail_sh  Ifail_so                     P_thickfail          P_thinfail               Ixfem", `${I(1)}${I(so)}${"".padStart(20)}${F(0)}${F(0)}${"".padStart(10)}${I(0)}`, "#              Dcrit                   D                   n                Dadv   fct_IDd", `${F(f.dcrit ?? 1)}${F(0)}${F(1)}${F(0)}${I(0)}`, "# table1_ID             Xscale1             Xscale2 table2_ID             Xscale3             Xscale4", `${I(fid)}${F(1)}${F(1)}${I(0)}${F(0)}${F(0)}`, "# fct_IDel           Fscale_el              EI_ref          Inst_start             Fad_exp    Ch_i_f", `${I(0)}${F(0)}${F(f.lc ?? 0)}${F(0)}${F(f.fade ?? 1)}${I(0)}`, "#  fct_IDt             FscaleT", `${I(0)}${F(0)}`);
		} else if (f.type === "biquad") {
			if (!f.erode) warnings.push(`OpenRadioss: o critério ${lbl} retira sempre os sólidos rompidos (não tem a opção de só anular a tensão)`);
			S.push(`/FAIL/BIQUAD/${id}`, "#                 c1                  c2                  c3                  c4                  c5", [
				0,
				1,
				2,
				3,
				4
			].map((j) => F(r[j] ?? 0)).join(""), "#        P_thickfail    M_Flag    S_Flag          Inst_start            fct_IDel              EI_ref", `${F(0)}${I(0)}${I(1)}${F(0)}${"".padStart(10)}${I(0)}${F(0)}`);
		} else S.push(`/FAIL/TBUTCHER/${id}`, "#             Lambda                   K               Sigma  Ifail_sh  Ifail_so     Iduct     Ixfem", `${F(1)}${F(1e-20)}${F((r[0] ?? 0) / 1e3)}${I(1)}${I(so)}${I(0)}${I(0)}`, "#                  a                   b                                                        Dadv", `${F(0)}${F(0)}${"".padStart(20)}${F(0)}`);
	});
	S.push(...curves);
	const prop = (id, label, isolid) => S.push(`/PROP/SOLID/${id}`, label, "#   Isolid    Ismstr               Icpre               Inpts    Itetra    Iframe                  dn", `${I(isolid)}${I(0)}${" ".repeat(10)}${I(isolid === 24 ? 1 : 0)}${" ".repeat(10)}${I(0)}${I(0)}${I(0)}${F(0)}`, "#                q_a                 q_b                   h            LAMBDA_V                MU_V", `${F(0)}${F(0)}${F(0)}${F(0)}${F(0)}`, "#             dt_min   istrain      IHKT", `${F(0)}${I(0)}${I(0)}`);
	prop(1, "hexaedros (Isolid 24)", 24);
	prop(2, "tetraedros", 0);
	const used = /* @__PURE__ */ new Set();
	const parts = [];
	let elements = 0;
	bodies.forEach((b, k) => {
		const hex = [], tet = [];
		for (const e of elementsOf(solidBlocks(m, [{ group: b.group }]))) {
			const st = SOLIDS[e.type];
			if (st.order !== 1) throw new Error("OpenRadioss: use elementos lineares (hexaedros de 8 nós ou tetraedros de 4) — os quadráticos não são próprios do explícito");
			(st.kind === "hex" ? hex : tet).push(e.nodes);
			e.nodes.forEach((n) => used.add(n));
		}
		if (hex.length) parts.push({
			id: 10 * (k + 1) + 1,
			kind: "hex",
			body: k,
			els: hex
		});
		if (tet.length) parts.push({
			id: 10 * (k + 1) + 2,
			kind: "tet",
			body: k,
			els: tet
		});
	});
	if (!parts.length) throw new Error("A malha não tem elementos de volume");
	const nodeIds = [...used].sort((a, b) => a - b);
	S.push("/NODE");
	for (const t of nodeIds) {
		const p = m.nodes.get(t);
		S.push(`${I(t)}${F(p[0])}${F(p[1])}${F(p[2])}`);
	}
	let eid = 1;
	for (const pt of parts) {
		S.push(`/PART/${pt.id}`, `${bodies[pt.body].group} ${pt.kind === "hex" ? "hexaedros" : "tetraedros"}`, `${I(pt.kind === "hex" ? 1 : 2)}${I(pt.body + 1)}${I(0)}`);
		S.push(`/${pt.kind === "hex" ? "BRICK" : "TETRA4"}/${pt.id}`);
		for (const e of pt.els) S.push(`${I(eid++)}${e.map(I).join("")}`);
		elements += pt.els.length;
	}
	let gid = 100;
	const group = (label, nodes) => {
		const id = ++gid;
		S.push(`/GRNOD/NODE/${id}`, title(label), ...ids(nodes));
		return id;
	};
	const faceNodes = (g) => [...new Set([...elementsOf(faceBlocks(m, g))].flatMap((e) => e.nodes))].sort((a, b) => a - b);
	let sid = 0, inter = 0;
	const surface = (label, segs) => {
		const id = ++sid;
		S.push(`/SURF/SEG/${id}`, title(label), "#  seg_ID  node_ID1  node_ID2  node_ID3  node_ID4", ...segs.map((e, k) => {
			const n = e.nodes.slice(0, e.nodes.length >= 8 || e.nodes.length === 4 ? 4 : 3);
			return `${I(k + 1)}${[...n, n[n.length === 4 ? 3 : 2]].slice(0, 4).map(I).join("")}`;
		}));
		return id;
	};
	for (const t of c.ties ?? []) {
		if (t.slaveNodes && c.edgeGroups?.[t.slave]) {
			warnings.push(`Contacto ${t.name}: escravo de nós em arestas ainda não está neste adaptador — ficou de fora`);
			continue;
		}
		const segs = [...elementsOf(faceBlocks(m, t.master))];
		const sSegs = [...elementsOf(faceBlocks(m, t.slave))];
		if (!segs.length || !sSegs.length) {
			warnings.push(`Contacto ${t.name}: faces sem malha`);
			continue;
		}
		const surf = surface(`mestra ${t.master}`, segs);
		if (t.kind === "contact" && D.impact) {
			const ss = surface(`escrava ${t.slave}`, sSegs);
			warnings.push(`Contacto ${t.name}: impacto por /INTER/TYPE7 (nos dois sentidos); se as faces começam coincidentes o Starter recusa (erro 611) — afaste os corpos`);
			const pairs = [[
				group(`nos ${t.slave}`, faceNodes(t.slave)),
				surf,
				`${t.slave} contra ${t.master}`
			], [
				group(`nos ${t.master}`, faceNodes(t.master)),
				ss,
				`${t.master} contra ${t.slave}`
			]];
			for (const [g, s, lbl] of pairs) S.push(`/INTER/TYPE7/${++inter}`, title(`impacto ${t.name}: ${lbl}`), "# grnod_id   surf_id      Istf      Ithe      Igap                Ibag      Idel     Icurv      Iadm", `${I(g)}${I(s)}${I(0)}${I(0)}${I(0)}${"".padStart(10)}${I(0)}${I(2)}${I(0)}${I(0)}`, "#          Fscalegap             Gap_max             Fpenmax", `${F(0)}${F(0)}${F(0)}`, "#              Stmin               Stmax          %mesh_size               dtmin  Irem_gap  Irem_i2", `${F(0)}${F(0)}${F(0)}${F(0)}${I(0)}${I(0)}`, "#              Stfac                Fric              GAPmin              Tstart               Tstop", `${F(1)}${F(t.mu ?? 0)}${F(0)}${F(0)}${F(0)}`, "#      IBC                        Inacti               VIS_S               VIS_F              Bumult", `${"".padStart(7)}000${"".padStart(20)}${I(6)}${F(0)}${F(0)}${F(0)}`, "#    Ifric    Ifiltr               Xfreq     Iform   sens_ID   fct_IDF             AscaleF   fric_ID", `${I(0)}${I(0)}${F(0)}${I(0)}${I(0)}${I(0)}${F(0)}${I(0)}`);
		} else if (t.kind === "contact") {
			const ss = surface(`escrava ${t.slave}`, sSegs);
			S.push(`/INTER/TYPE24/${++inter}`, title(`contacto ${t.name}`), "# surf_ID1  surf_ID2      Istf                       Irem_i2                Idel", `${I(ss)}${I(surf)}${I(0)}${"".padStart(20)}${I(0)}${"".padStart(10)}${I(0)}`, "# grnd_IDs                         Iedge          Edge_angle           Gap_max_s           Gap_max_m", `${I(0)}${"".padStart(20)}${I(0)}${F(0)}${F(0)}${F(0)}`, "#              Stmin               Stmax     Igap0     Ipen0           Ipen_max", `${F(0)}${F(0)}${I(0)}${I(0)}${F(0)}`, "#              Stfac                Fric                                  Tstart               Tstop", `${F(1)}${F(t.mu ?? 0)}${"".padStart(20)}${F(0)}${F(0)}`, "#      IBC                        Inacti                VISs", `${"000".padStart(10)}${"".padStart(20)}${I(0)}${F(0)}`, "#    Ifric    Ifiltr               Xfreq             sens_ID", `${I(0)}${I(0)}${F(0)}${"".padStart(10)}${I(0)}`);
		} else {
			const g = group(`escrava ${t.slave}`, faceNodes(t.slave));
			S.push(`/INTER/TYPE2/${++inter}`, title(`colado ${t.name}`), "#grnd_IDs  surf_IDm    Ignore  Spotflag     Level   Isearch     Idel2                        dsearch", `${I(g)}${I(surf)}${I(1)}${I(0)}${I(0)}${I(0)}${I(0)}${"".padStart(10)}${F(Math.max(t.tolerance, .001))}`);
		}
	}
	S.push("/FUNCT/1", "amplitude", "#                  X                   Y", ...D.amplitude.map(([t, v]) => `${F(t * 1e3)}${F(v)}`));
	let bcs = 0, loads = 0, imps = 0, impv = 0;
	for (const ld of c.loads) {
		if (ld.kind === "spring") throw new Error("OpenRadioss: as molas ainda não estão neste adaptador (use o CalculiX)");
		if (ld.kind === "coupling") throw new Error("OpenRadioss: os acoplamentos (RBE2/RBE3) ainda não estão neste adaptador (use o CalculiX)");
		if (ld.kind === "displacement" && ld.csys) throw new Error("OpenRadioss: os deslocamentos em referencial local ainda não estão neste adaptador (use o CalculiX)");
		if (ld.kind === "thermalField") throw new Error("OpenRadioss: o campo de temperatura ainda não está neste adaptador (use o CalculiX ou o code_aster na estática)");
		if (ld.kind === "mass") throw new Error("OpenRadioss: as massas pontuais ainda não estão neste adaptador (use o CalculiX)");
		if (ld.kind === "pointForce") throw new Error("OpenRadioss: a força pontual ainda não está neste adaptador (use força nas faces)");
		if (ld.kind === "fixed" || ld.kind === "displacement") {
			const fix = ld.kind === "fixed" ? [
				true,
				true,
				true
			] : ld.u.map((u) => u === 0);
			const g = group(`apoio ${ld.group}`, faceNodes(ld.group));
			if (fix.some(Boolean)) S.push(`/BCS/${++bcs}`, `apoio ${ld.group}`, "#  Tra rot   skew_ID  grnod_ID", `   ${fix.map((x) => x ? "1" : "0").join("")} 000${I(0)}${I(g)}`);
			if (ld.kind === "displacement") ld.u.forEach((u, k) => {
				if (u === null || u === 0) return;
				S.push(ld.velocity ? `/IMPVEL/${++impv}` : `/IMPDISP/${++imps}`, `${ld.velocity ? "velocidade" : "deslocamento"} ${"XYZ"[k]} ${ld.group}`, "#funct_IDT       Dir   skew_ID sensor_ID  grnod_ID  frame_ID     Icoor", `${I(1)}${"XYZ"[k].padStart(10)}${I(0)}${I(0)}${I(g)}${I(0)}${I(0)}`, "#           Ascale_x            Fscale_Y              Tstart               Tstop", `${F(1)}${F(u)}${F(0)}${F(0)}`);
			});
		}
	}
	const nodal = /* @__PURE__ */ new Map();
	const add = (n, f) => {
		const a = nodal.get(n) ?? [
			0,
			0,
			0
		];
		for (let k = 0; k < 3; k++) a[k] += f[k];
		nodal.set(n, a);
	};
	const centers = /* @__PURE__ */ new Map();
	for (const e of elementsOf(solidBlocks(m, c.bodies))) {
		const st = SOLIDS[e.type];
		const P = e.nodes.slice(0, st.corners).map((n) => m.nodes.get(n));
		const ce = [
			0,
			1,
			2
		].map((q) => P.reduce((s, p) => s + p[q], 0) / P.length);
		for (const f of st.faces) centers.set(f.map((i) => e.nodes[i]).sort((a, b) => a - b).join(","), ce);
	}
	for (const ld of c.loads) if (ld.kind === "force") {
		const fs = [...elementsOf(faceBlocks(m, ld.group))].map((e) => ({
			e,
			fi: faceIntegrals(e.type, e.nodes.map((n) => m.nodes.get(n)))
		}));
		const A = fs.reduce((s, x) => s + x.fi.area, 0);
		if (!(A > 0)) {
			warnings.push(`Força no grupo ${ld.group} sem área`);
			continue;
		}
		for (const { e, fi } of fs) e.nodes.forEach((n, i) => add(n, [
			0,
			1,
			2
		].map((k) => ld.f[k] * fi.nodal[i] / A)));
	} else if (ld.kind === "pressure") for (const e of elementsOf(faceBlocks(m, ld.group))) {
		const P = e.nodes.map((n) => m.nodes.get(n));
		const fi = faceIntegrals(e.type, P);
		const corners = e.nodes.slice(0, e.type === 2 || e.type === 9 ? 3 : 4);
		const ce = centers.get([...corners].sort((a, b) => a - b).join(","));
		const nv = fi.vec.reduce((s, v) => [
			s[0] + v[0],
			s[1] + v[1],
			s[2] + v[2]
		], [
			0,
			0,
			0
		]);
		const sgn = ce ? Math.sign(nv[0] * (P[0][0] - ce[0]) + nv[1] * (P[0][1] - ce[1]) + nv[2] * (P[0][2] - ce[2])) || 1 : 1;
		e.nodes.forEach((n, i) => add(n, fi.vec[i].map((v) => -ld.p * sgn * v)));
	}
	else if (ld.kind === "gravity") {
		const all = group("todos os nós", nodeIds);
		ld.g.forEach((g, k) => {
			if (g) S.push(`/GRAV/${++loads}`, "gravidade", "#funct_IDT       Dir   skew_ID sensor_ID  grnod_ID                       Ascalex             Fscaley", `${I(1)}${"XYZ"[k].padStart(10)}${I(0)}${I(0)}${I(all)}${" ".repeat(10)}${F(1)}${F(g * 1e-6)}`);
		});
	} else if (ld.kind !== "fixed" && ld.kind !== "displacement") warnings.push(`OpenRadioss: condição "${ld.kind}" ignorada (térmica)`);
	for (let k = 0; k < 3; k++) {
		const byVal = /* @__PURE__ */ new Map();
		for (const [n, f] of nodal) {
			if (Math.abs(f[k]) < 1e-14) continue;
			const key = f[k].toPrecision(9);
			const x = byVal.get(key) ?? {
				v: f[k],
				nodes: []
			};
			x.nodes.push(n);
			byVal.set(key, x);
		}
		for (const { v, nodes } of byVal.values()) {
			const g = group(`carga ${"XYZ"[k]} ${v.toPrecision(4)} N`, nodes.sort((a, b) => a - b));
			S.push(`/CLOAD/${++loads}`, `forca ${"XYZ"[k]}`, "#funct_IDT       Dir   skew_ID sensor_ID  grnod_ID                       Ascalex             Fscaley", `${I(1)}${"XYZ"[k].padStart(10)}${I(0)}${I(0)}${I(g)}${" ".repeat(10)}${F(1)}${F(v / 1e3)}`);
		}
	}
	if (!bcs) warnings.push("Sem apoios: o modelo pode ter movimento de corpo rígido");
	if (D.alpha || D.beta) {
		const all = group("amortecimento", nodeIds);
		S.push("/DAMP/1", "Rayleigh", "#              alpha                beta  grnod_ID   skew_ID              Tstart               Tstop", `${F(D.alpha / 1e3)}${F(D.beta * 1e3)}${I(all)}${I(0)}${F(0)}${F(0)}`);
	}
	if (D.v0) {
		const all = group("velocidade inicial", nodeIds);
		S.push("/INIVEL/TRA/1", "velocidade inicial", "#                 Vx                  Vy                  Vz  grnod_ID   skew_ID", `${F(D.v0[0])}${F(D.v0[1])}${F(D.v0[2])}${I(all)}${I(0)}`);
	}
	S.push("/END");
	const T = D.duration * 1e3;
	const E = [
		"#RADIOSS ENGINE",
		`/RUN/${name}/1`,
		F(T + T / D.frames / 2),
		"/ANIM/DT",
		`${F(0)}${F(T / D.frames)}`,
		"/ANIM/VECT/DISP",
		"/ANIM/ELEM/VONM",
		...c.nonlinear?.plasticity ? ["/ANIM/ELEM/EPSP"] : [],
		"/PRINT/-1000",
		"/TFILE/4",
		F(T / 200),
		...D.massScaling ? [
			"/DT/NODA/CST/0",
			"#             Tscale               Tmin",
			`${F(.9)}${F(D.massScaling * 1e3)}`
		] : []
	];
	if (D.massScaling) warnings.push(`OpenRadioss: escala de massa ativa (passo mínimo ${D.massScaling} s) — confirme a massa acrescentada no resumo; acima de poucos % a resposta dinâmica muda`);
	if (D.dt) warnings.push("OpenRadioss: o passo é o estável calculado pelo Engine (o passo indicado é ignorado)");
	return {
		starter: S.join("\n") + "\n",
		engine: E.join("\n") + "\n",
		name,
		warnings,
		nodes: nodeIds.length,
		elements
	};
}
/** Lê um VTK legado ASCII (UNSTRUCTURED_GRID) do anim_to_vtk. */
function parseVtk(text) {
	const tok = text.split(/\s+/).filter(Boolean);
	let i = 0;
	const f = {
		time: 0,
		nodeIds: [],
		points: [],
		vectors: {},
		cellScalars: {},
		cells: [],
		cellTypes: []
	};
	let section = null, nPts = 0, nCells = 0;
	while (i < tok.length) {
		const t = tok[i++];
		if (t === "TIME" && tok[i] === "1" && tok[i + 1] === "1") {
			i += 3;
			f.time = Number(tok[i++]);
		} else if (t === "POINTS") {
			nPts = Number(tok[i++]);
			i++;
			for (let k = 0; k < 3 * nPts; k++) f.points.push(Number(tok[i++]));
		} else if (t === "CELLS") {
			nCells = Number(tok[i++]);
			i++;
			for (let k = 0; k < nCells; k++) {
				const n = Number(tok[i++]);
				const c = [];
				for (let q = 0; q < n; q++) c.push(Number(tok[i++]));
				f.cells.push(c);
			}
		} else if (t === "CELL_TYPES") {
			const n = Number(tok[i++]);
			for (let k = 0; k < n; k++) f.cellTypes.push(Number(tok[i++]));
		} else if (t === "POINT_DATA") {
			section = "point";
			i++;
		} else if (t === "CELL_DATA") {
			section = "cell";
			i++;
		} else if (t === "SCALARS") {
			const nameParts = [];
			while (i < tok.length && !/^(int|float|double)$/.test(tok[i])) nameParts.push(tok[i++]);
			const name = nameParts.join(" ");
			i++;
			if (/^\d+$/.test(tok[i])) i++;
			if (tok[i] === "LOOKUP_TABLE") i += 2;
			const n = section === "point" ? nPts : nCells;
			const vals = [];
			for (let k = 0; k < n; k++) vals.push(Number(tok[i++]));
			if (section === "point" && name === "NODE_ID") f.nodeIds = vals;
			else if (section === "cell") f.cellScalars[name] = vals;
		} else if (t === "VECTORS") {
			const nameParts = [];
			while (i < tok.length && !/^(int|float|double)$/.test(tok[i])) nameParts.push(tok[i++]);
			i++;
			const vals = [];
			for (let k = 0; k < 3 * nPts; k++) vals.push(Number(tok[i++]));
			f.vectors[nameParts.join(" ")] = vals;
		}
	}
	return f;
}
/**
* Blocos nodais (formato do .frd: DISP em mm, VMIS em MPa, valor = tempo em s) a partir das
* animações: deslocamentos pelo NODE_ID e von Mises por célula, média nos nós dos elementos.
*/
function radiossBlocks(frames) {
	const out = [];
	for (const fr of frames) {
		const t = fr.time / 1e3;
		const dKey = Object.keys(fr.vectors).find((k) => /disp/i.test(k));
		if (dKey) {
			const v = fr.vectors[dKey], data = /* @__PURE__ */ new Map();
			fr.nodeIds.forEach((id, p) => data.set(id, [
				v[3 * p],
				v[3 * p + 1],
				v[3 * p + 2]
			]));
			out.push({
				name: "DISP",
				value: t,
				components: [
					"D1",
					"D2",
					"D3"
				],
				data
			});
		}
		const sKey = Object.keys(fr.cellScalars).find((k) => /mises/i.test(k));
		if (sKey) {
			const s = fr.cellScalars[sKey], sum = /* @__PURE__ */ new Map();
			fr.cells.forEach((c, e) => {
				if (fr.cellTypes[e] !== 10 && fr.cellTypes[e] !== 12) return;
				for (const p of c) {
					const id = fr.nodeIds[p];
					const a = sum.get(id) ?? [0, 0];
					a[0] += s[e] * 1e3;
					a[1]++;
					sum.set(id, a);
				}
			});
			out.push({
				name: "VMIS",
				value: t,
				components: ["VM"],
				data: new Map([...sum].map(([id, [a, n]]) => [id, [a / n]]))
			});
		}
		const pKey = Object.keys(fr.cellScalars).find((k) => /plastic|epsp/i.test(k));
		if (pKey) {
			const s = fr.cellScalars[pKey], sum = /* @__PURE__ */ new Map();
			fr.cells.forEach((c, e) => {
				if (fr.cellTypes[e] !== 10 && fr.cellTypes[e] !== 12) return;
				for (const p of c) {
					const id = fr.nodeIds[p];
					const a = sum.get(id) ?? [0, 0];
					a[0] += s[e];
					a[1]++;
					sum.set(id, a);
				}
			});
			out.push({
				name: "PE",
				value: t,
				components: ["PE"],
				data: new Map([...sum].map(([id, [a, n]]) => [id, [a / n]]))
			});
		}
	}
	return out;
}
const NUM = String.raw`[-+]?\d*\.?\d+(?:[Ee][-+]?\d+)?`;
const CYCLE_RE = new RegExp(String.raw`^\s*(\d+)\s+(${NUM})\s+(${NUM})\s+([A-Z][A-Z0-9_]*)\s+(\d+)\s+(${NUM})%\s+(${NUM})\s+(${NUM})\s+(${NUM})\s+(${NUM})(?:\s+(${NUM})%?\s+(${NUM})\s+(${NUM}))?\s*$`);
/** Linhas «CYCLE TIME TIME-STEP ELEMENT ERROR I-ENERGY K-ENERGY T K-ENERGY R EXT-WORK [MAS.ERR TOTAL MASS MASS ADDED]». */
function parseRadiossListing(text) {
	const out = [];
	for (const line of text.split(/\r?\n/)) {
		const m = CYCLE_RE.exec(line);
		if (!m) continue;
		const n = (i) => Number(m[i]);
		out.push({
			cycle: n(1),
			time: n(2),
			dt: n(3),
			elType: m[4],
			elId: n(5),
			error: n(6),
			ie: n(7),
			ke: n(8),
			keRot: n(9),
			ext: n(10),
			...m[12] !== void 0 ? {
				totalMass: n(12),
				addedMass: n(13)
			} : {}
		});
	}
	return out;
}
const ENERGY_COLS = [
	[
		"ie",
		"Interna",
		/^INTERNAL ENERGY$/i
	],
	[
		"ke",
		"Cinética",
		/^KINETIC ENERGY$/i
	],
	[
		"ext",
		"Trabalho externo",
		/^EXTERNAL WORK$/i
	],
	[
		"contact",
		"Contacto",
		/^CONTACT ENERGY$/i
	],
	[
		"hg",
		"Hourglass",
		/^HOURGLASS ENERGY$/i
	]
];
/** CSV do th_to_csv sobre o T01 (cabeçalho entre aspas, «time» em ms): só as energias globais. */
function parseThCsv(text) {
	const lines = text.split(/\r?\n/).filter((l) => l.trim());
	if (lines.length < 2) return void 0;
	const head = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, "").trim());
	const ti = head.findIndex((h) => /^time$/i.test(h));
	if (ti < 0) return void 0;
	const cols = ENERGY_COLS.map(([key, label, re]) => ({
		key,
		label,
		i: head.findIndex((h) => re.test(h))
	})).filter((c) => c.i >= 0);
	if (!cols.length) return void 0;
	const rows = lines.slice(1).map((l) => l.split(",").map(Number)).filter((r) => r.length >= head.length && r.every(Number.isFinite));
	return {
		times: rows.map((r) => r[ti] / 1e3),
		series: cols.map((c) => ({
			key: c.key,
			label: c.label,
			unit: "J",
			values: rows.map((r) => r[c.i])
		}))
	};
}
/** Sem T01 legível: interna, cinética (translação + rotação) e trabalho externo das linhas de ciclo. */
function listingEnergies(rows) {
	if (rows.length < 2) return void 0;
	return {
		times: rows.map((r) => r.time / 1e3),
		series: [
			{
				key: "ie",
				label: "Interna",
				unit: "J",
				values: rows.map((r) => r.ie)
			},
			{
				key: "ke",
				label: "Cinética",
				unit: "J",
				values: rows.map((r) => r.ke + r.keRot)
			},
			{
				key: "ext",
				label: "Trabalho externo",
				unit: "J",
				values: rows.map((r) => r.ext)
			}
		]
	};
}
/**
* Verificações do explícito: hourglass > 10 % da interna, erro de energia > 5 %, passo crítico e o elemento
* que o controla, massa acrescentada pela escala de massa. Linhas de resumo e avisos.
*/
function radiossEnergyChecks(rows, e) {
	const summary = [], warnings = [];
	if (rows.length) {
		const crit = rows.reduce((a, b) => b.dt < a.dt ? b : a);
		summary.push(["Passo crítico", `${(crit.dt / 1e3).toExponential(3)} s (mínimo; inicial ${(rows[0].dt / 1e3).toExponential(3)} s), controlado pelo elemento ${crit.elType} ${crit.elId}`]);
		const last = rows[rows.length - 1];
		if (last.totalMass !== void 0 && last.addedMass !== void 0) {
			const pct = last.totalMass > 0 ? 100 * last.addedMass / last.totalMass : 0;
			summary.push(["Massa acrescentada", `${last.addedMass.toPrecision(3)} kg (${pct.toFixed(2)} % de ${last.totalMass.toPrecision(4)} kg)`]);
			if (pct > 5) warnings.push(`OpenRadioss: a escala de massa acrescentou ${pct.toFixed(1)} % da massa — a resposta dinâmica fica alterada; baixe o passo mínimo ou refine onde o passo é crítico`);
		}
		const errMax = rows.reduce((a, r) => Math.max(a, Math.abs(r.error)), 0);
		summary.push(["Erro de energia", `${errMax.toFixed(1)} % (máximo do listing)`]);
		if (errMax > 5) warnings.push(`OpenRadioss: erro de energia de ${errMax.toFixed(1)} % (> 5 %) — o balanço não fecha; reveja contactos, hourglass e passo`);
	}
	const peak = (k) => {
		const s = e?.series.find((x) => x.key === k);
		return s ? Math.max(0, ...s.values.map(Math.abs)) : void 0;
	};
	const ie = peak("ie"), hg = peak("hg"), ct = peak("contact");
	if (hg === void 0) summary.push(["Energia de hourglass", "não disponível (sem o T01 convertido pelo th_to_csv)"]);
	else {
		const pct = ie ? 100 * hg / ie : 0;
		summary.push(["Energia de hourglass", `${hg.toPrecision(3)} J máx. (${pct.toFixed(1)} % da interna)`]);
		if (pct > 10) warnings.push(`OpenRadioss: energia de hourglass ${pct.toFixed(1)} % da interna (> 10 %) — modos espúrios; refine a malha ou use elementos tetraédricos/integração completa`);
	}
	if (ct !== void 0) summary.push(["Energia de contacto", `${ct.toPrecision(3)} J máx.`]);
	return {
		summary,
		warnings
	};
}
// src/sim/aster.ts
const num = (x) => Number.isInteger(x) ? `${x}.` : trimNum(x.toPrecision(12));
/** Nó da malha mais próximo de cada força pontual (ordem das condições `pointForce`), com a distância ao ponto pedido. */
function pointNodes(c, m, nodes) {
	return c.loads.flatMap((ld) => {
		if (ld.kind !== "pointForce") return [];
		let best = -1, bd = Infinity;
		for (const t of nodes) {
			const q = m.nodes.get(t);
			const d = (q[0] - ld.point[0]) ** 2 + (q[1] - ld.point[1]) ** 2 + (q[2] - ld.point[2]) ** 2;
			if (d < bd) {
				bd = d;
				best = t;
			}
		}
		return [{
			node: best,
			dist: Math.sqrt(bd)
		}];
	});
}
/** Malha ASTER: COOR_3D, elementos de volume e de face, GROUP_MA e GROUP_NO com os nomes dos grupos. */
function asterMesh(c, m) {
	if (!c.shell && !solidBlocks(m, c.bodies).length) throw new Error("A malha não tem elementos de volume nos grupos dos corpos");
	const L = [
		"TITRE",
		` ${safeAscii(c.title, 70)}`,
		"FINSF",
		"%"
	];
	const used = /* @__PURE__ */ new Set();
	const cells = [];
	const bodyCells = {};
	const shellCell = /* @__PURE__ */ new Map();
	const key = (n) => [...n].sort((a, b) => a - b).join(",");
	if (c.shell) {
		const blocks = shellBlocks(m);
		if (!blocks.length) throw new Error("A malha não tem elementos de casca (grupo SHELL)");
		bodyCells.SOLID = [];
		for (const b of blocks) {
			const fn = c.faces[b.entity - 1]?.normal;
			for (const e of elementsOf([b])) {
				const [a, p, q] = e.nodes.slice(0, 3).map((t) => m.nodes.get(t));
				const u = [
					p[0] - a[0],
					p[1] - a[1],
					p[2] - a[2]
				], v = [
					q[0] - a[0],
					q[1] - a[1],
					q[2] - a[2]
				];
				const nz = fn ? fn[0] * (u[1] * v[2] - u[2] * v[1]) + fn[1] * (u[2] * v[0] - u[0] * v[2]) + fn[2] * (u[0] * v[1] - u[1] * v[0]) : 1;
				const n = (e.type === 9 ? nz < 0 ? [
					0,
					2,
					1,
					5,
					4,
					3
				] : [
					0,
					1,
					2,
					3,
					4,
					5
				] : nz < 0 ? [
					0,
					2,
					1
				] : [
					0,
					1,
					2
				]).map((i) => e.nodes[i]);
				n.forEach((x) => used.add(x));
				const name = `M${cells.length + 1}`;
				cells.push({
					name,
					type: e.type === 9 ? "TRIA6" : "TRIA3",
					nodes: n
				});
				bodyCells.SOLID.push(name);
				shellCell.set(key(n), name);
			}
		}
	} else for (const g of c.bodies?.length ? c.bodies.map((b) => b.group) : ["SOLID"]) {
		bodyCells[g] = [];
		for (const e of elementsOf(solidBlocks(m, [{ group: g }]))) {
			const st = SOLIDS[e.type];
			const n = st.toAster.map((i) => e.nodes[i]);
			n.forEach((x) => used.add(x));
			cells.push({
				name: `M${cells.length + 1}`,
				type: st.aster,
				nodes: n
			});
			bodyCells[g].push(cells.at(-1).name);
		}
	}
	const nodeOrder = [...used].sort((a, b) => a - b);
	L.push("COOR_3D");
	for (const t of nodeOrder) L.push(`N${t} ${m.nodes.get(t).map(num).join(" ")}`);
	L.push("FINSF", "%");
	const section = (list) => {
		for (const type of [...new Set(list.map((x) => x.type))]) {
			L.push(type);
			for (const e of list) if (e.type === type) for (let k = 0; k < e.nodes.length; k += 8) L.push(`${k ? "  " : `${e.name} `}${e.nodes.slice(k, k + 8).map((x) => `N${x}`).join(" ")}`);
			L.push("FINSF", "%");
		}
	};
	section(cells);
	const faceGroups = {};
	const nodeGroups = {};
	const areas = {};
	const faces = [];
	for (const name of Object.keys(c.groups)) {
		faceGroups[name] = [];
		const ns = /* @__PURE__ */ new Set();
		let A = 0;
		for (const { type, nodes } of elementsOf(faceBlocks(m, name))) {
			nodes.forEach((x) => ns.add(x));
			A += faceIntegrals(type, nodes.map((x) => m.nodes.get(x))).area;
			const own = c.shell ? shellCell.get(key(nodes)) : void 0;
			if (own) {
				faceGroups[name].push(own);
				continue;
			}
			const id = `F${faces.length + 1}`;
			faces.push({
				name: id,
				type: FACES[type].aster,
				nodes: FACES[type].toAster.map((i) => nodes[i])
			});
			faceGroups[name].push(id);
		}
		nodeGroups[name] = [...ns].sort((a, b) => a - b);
		areas[name] = A;
	}
	section(faces);
	const warnings = [];
	const edgeNodes = {};
	const forceEdges = new Set(c.loads.flatMap((ld) => ld.kind === "force" ? [ld.group] : []));
	Object.keys(c.edgeGroups ?? {}).forEach((name, k) => {
		const w = /* @__PURE__ */ new Map();
		let len = 0;
		for (const { type, nodes } of elementsOf(edgeBlocks(m, name))) {
			const li = lineIntegrals(type, nodes.map((x) => m.nodes.get(x)));
			len += li.length;
			nodes.forEach((x, i) => w.set(x, (w.get(x) ?? 0) + li.nodal[i]));
		}
		if (!w.size) warnings.push(`O grupo ${name} não tem linhas na malha`);
		if ([...w.keys()].some((x) => !used.has(x))) warnings.push(`Grupo ${name}: nós das arestas fora dos elementos${c.shell ? " de casca" : " de volume"}`);
		const ns = [...w.keys()].filter((x) => used.has(x)).sort((a, b) => a - b);
		nodeGroups[name] = ns;
		if (forceEdges.has(name) && len > 0) {
			edgeNodes[name] = ns.map((x, i) => ({
				group: `E${k + 1}_${i + 1}`,
				w: w.get(x) / len
			}));
			ns.forEach((x, i) => nodeGroups[`E${k + 1}_${i + 1}`] = [x]);
		}
	});
	const springs = [];
	const points = [];
	const springCells = {};
	c.loads.forEach((ld, j) => {
		if (ld.kind !== "spring") return;
		const ws = [...springWeights(c.edgeGroups?.[ld.group] ? [...elementsOf(edgeBlocks(m, ld.group))].map(({ type, nodes }) => ({
			n: nodes,
			nodal: lineIntegrals(type, nodes.map((x) => m.nodes.get(x))).nodal
		})) : [...elementsOf(faceBlocks(m, ld.group))].map(({ type, nodes }) => ({
			n: nodes,
			nodal: faceIntegrals(type, nodes.map((x) => m.nodes.get(x))).nodal
		})))].filter(([n]) => used.has(n));
		if (!ws.length) {
			warnings.push(`Mola ${ld.group}: grupo sem nós na malha`);
			return;
		}
		const byK = /* @__PURE__ */ new Map();
		for (const [n, wi] of ws) {
			const k = ld.k.map((x) => x * wi);
			const key = k.map(num).join(",");
			if (!byK.has(key)) byK.set(key, {
				k,
				cells: []
			});
			const id = `S${points.length + 1}`;
			points.push({
				name: id,
				type: "POI1",
				nodes: [n]
			});
			byK.get(key).cells.push(id);
		}
		let q = 0;
		for (const { k, cells: ids } of byK.values()) {
			const g = `K${j + 1}_${++q}`;
			springCells[g] = ids;
			springs.push({
				group: g,
				k
			});
		}
	});
	const masses = [];
	c.loads.forEach((ld, j) => {
		if (ld.kind !== "mass" || !(ld.m > 0)) return;
		const ws = [...springWeights(c.edgeGroups?.[ld.group] ? [...elementsOf(edgeBlocks(m, ld.group))].map(({ type, nodes }) => ({
			n: nodes,
			nodal: lineIntegrals(type, nodes.map((x) => m.nodes.get(x))).nodal
		})) : [...elementsOf(faceBlocks(m, ld.group))].map(({ type, nodes }) => ({
			n: nodes,
			nodal: faceIntegrals(type, nodes.map((x) => m.nodes.get(x))).nodal
		})))].filter(([n]) => used.has(n));
		if (!ws.length) {
			warnings.push(`Massa ${ld.group}: grupo sem nós na malha`);
			return;
		}
		const byM = /* @__PURE__ */ new Map();
		for (const [n, wi] of ws) {
			const key = num(ld.m * wi);
			if (!byM.has(key)) byM.set(key, {
				m: ld.m * wi,
				cells: [],
				nodes: []
			});
			const id = `S${points.length + 1}`;
			points.push({
				name: id,
				type: "POI1",
				nodes: [n]
			});
			byM.get(key).cells.push(id);
			byM.get(key).nodes.push(n);
		}
		let q = 0;
		for (const { m: mi, cells: ids, nodes } of byM.values()) {
			const g = `M${j + 1}_${++q}`;
			springCells[g] = ids;
			nodeGroups[`MN${j + 1}_${q}`] = nodes;
			masses.push({
				group: g,
				nodes: `MN${j + 1}_${q}`,
				m: mi
			});
		}
	});
	section(points);
	const block = (kw, name, ids) => {
		L.push(kw, name);
		for (let k = 0; k < ids.length; k += 10) L.push(ids.slice(k, k + 10).join(" "));
		L.push("FINSF", "%");
	};
	block("GROUP_MA", "SOLID", cells.map((e) => e.name));
	for (const [g, ids] of Object.entries(bodyCells)) if (g !== "SOLID") block("GROUP_MA", g, ids);
	for (const [g, ids] of Object.entries(faceGroups)) if (ids.length) block("GROUP_MA", g, ids);
	for (const [g, ids] of Object.entries(springCells)) block("GROUP_MA", g, ids);
	pointNodes(c, m, nodeOrder).forEach((n, k) => {
		if (n.node >= 0) nodeGroups[`PF${k + 1}`] = [n.node];
	});
	for (const [g, ns] of Object.entries(nodeGroups)) if (ns.length) block("GROUP_NO", g, ns.map((x) => `N${x}`));
	const supportNodes = new Set(c.loads.flatMap((ld) => ld.kind === "fixed" || ld.kind === "displacement" ? nodeGroups[ld.group] ?? [] : []));
	for (const t of c.ties ?? []) {
		const ns = (nodeGroups[t.slave] ?? []).filter((x) => !supportNodes.has(x));
		if (ns.length) block("GROUP_NO", `${t.slave}_L`, ns.map((x) => `N${x}`));
	}
	block("GROUP_NO", "NALL", nodeOrder.map((x) => `N${x}`));
	L.push("FIN");
	return {
		mail: L.join("\n") + "\n",
		nodeOrder,
		areas,
		edgeNodes,
		springs,
		masses,
		warnings
	};
}
/** Ficheiro de comandos (.comm, sintaxe Python do code_aster) e .export para o run_aster. */
function asterCase(c, m) {
	if (c.solidLaminate) throw new Error("code_aster: o laminado sólido ainda não está neste adaptador (use o CalculiX)");
	if (c.analysis !== "static" && c.analysis !== "modal" && c.analysis !== "dynamic") throw new Error(`code_aster: análise "${c.analysis}" ainda não suportada neste adaptador (use o CalculiX)`);
	if ((c.ties ?? []).some((t) => t.kind === "contact")) throw new Error("code_aster: o contacto com separação ainda não está neste adaptador (use o CalculiX ou contacto colado)");
	if (c.loads.some((l) => l.kind === "coupling")) throw new Error("code_aster: os acoplamentos (RBE2/RBE3) ainda não estão neste adaptador (use o CalculiX)");
	if (c.loads.some((l) => (l.kind === "displacement" || l.kind === "spring") && l.csys)) throw new Error("code_aster: os referenciais locais (deslocamentos e molas) ainda não estão neste adaptador (use o CalculiX)");
	if (c.analysis === "static" && (c.steps?.length ?? 0) > 1) throw new Error("code_aster: os passos de carga múltiplos ainda não estão neste adaptador (use o CalculiX)");
	const shell = c.shell;
	if (shell) {
		if (shell.plies?.length || shell.regions?.some((r) => r.plies.length)) throw new Error("code_aster: o laminado em casca ainda não está neste adaptador (use o CalculiX)");
		if (c.bodies?.length) throw new Error("code_aster: casca só com um corpo");
		if (c.analysis === "dynamic" || c.nonlinear) throw new Error("code_aster: casca só na estática linear e na modal (use o CalculiX)");
	}
	const { mail, nodeOrder, areas, edgeNodes, springs, masses, warnings } = asterMesh(c, m);
	const mat = c.material;
	const nl = c.analysis === "static" ? c.nonlinear : void 0;
	const plas = !!c.nonlinear?.plasticity && (c.analysis === "static" || c.analysis === "dynamic");
	const creep = c.analysis === "static" ? c.nonlinear?.creep : void 0;
	if (creep && plas) throw new Error("code_aster: fluência com plasticidade ainda não (use o CalculiX)");
	if (creep && c.nonlinear?.geometry) throw new Error("code_aster: fluência com grandes deslocamentos ainda não (use o CalculiX)");
	if (springs.length && (nl || plas || creep || c.dynamic?.scheme === "explicit")) throw new Error("code_aster: as molas só estão na estática linear, modal e dinâmica implícita (use o CalculiX)");
	if (masses.length && (nl || plas || creep || c.dynamic?.scheme === "explicit")) throw new Error("code_aster: as massas só estão na estática linear, modal e dinâmica implícita (use o CalculiX)");
	const discrete = [...springs.map((s) => s.group), ...masses.map((x) => x.group)];
	const C = [];
	C.push(`# ${safeAscii(c.title, Infinity)} -- gerado pelo CAD prototipo (unidades: mm, N, MPa, t, s)`);
	for (const h of c.hypotheses) C.push(`# ${safeAscii(h, Infinity)}`);
	C.push("DEBUT(LANG='FR')", "MA = LIRE_MAILLAGE(FORMAT='ASTER', UNITE=20)");
	const presGroups = c.loads.flatMap((ld) => ld.kind === "pressure" ? [`'${ld.group}'`] : []);
	const quad = !!shell && shellBlocks(m).some((b) => b.type === 9);
	if (quad) C.push("MA = CREA_MAILLAGE(MAILLAGE=MA, MODI_MAILLE=_F(TOUT='OUI', OPTION='TRIA6_7'))");
	if (presGroups.length && !shell) C.push(`MA = MODI_MAILLAGE(reuse=MA, MAILLAGE=MA, ORIE_PEAU=_F(GROUP_MA_PEAU=(${presGroups.join(", ")},)))`);
	const hex = c.mesh.element === "hex";
	const explicit = c.dynamic?.scheme === "explicit";
	const modelisation = shell ? quad ? "COQUE_3D" : "DKT" : hex && c.mesh.integration === "reduced" && !explicit ? "3D_SI" : "3D";
	if (hex && c.mesh.integration === "reduced" && explicit) warnings.push("code_aster explícito: os hexaedros passam a integração completa (o 3D_SI não tem explícito)");
	if (hex && c.mesh.order === 1 && c.mesh.integration !== "reduced") warnings.push("code_aster: HEXA8 com integração completa (o code_aster não tem modos incompatíveis como o C3D8I) bloqueia em flexão — use hexaedros de 20 nós ou o CalculiX");
	const springAffe = discrete.length ? `, _F(GROUP_MA=(${discrete.map((g) => `'${g}'`).join(", ")},), PHENOMENE='MECANIQUE', MODELISATION='DIS_T')` : "";
	C.push(`MO = AFFE_MODELE(MAILLAGE=MA, AFFE=(_F(TOUT='OUI', PHENOMENE='MECANIQUE', MODELISATION='${modelisation}')${springAffe},))`);
	const dis = [
		...springs.map((s) => `_F(GROUP_MA='${s.group}', CARA='K_T_D_N', VALE=(${s.k.map(num).join(", ")}))`),
		...springs.length ? [`_F(GROUP_MA=(${springs.map((s) => `'${s.group}'`).join(", ")},), CARA='M_T_D_N', VALE=0.)`] : [],
		...masses.flatMap((x) => [`_F(GROUP_MA='${x.group}', CARA='K_T_D_N', VALE=(0., 0., 0.))`, `_F(GROUP_MA='${x.group}', CARA='M_T_D_N', VALE=${num(x.m)})`])
	];
	const coque = shell ? `COQUE=_F(GROUP_MA='SOLID', EPAIS=${num(shell.thickness)}, VECTEUR=(1., 0., 0.))` : "";
	if (dis.length || coque) C.push(`CARA = AFFE_CARA_ELEM(MODELE=MO, ${[dis.length && `DISCRET=(${dis.join(", ")})`, coque].filter(Boolean).join(", ")})`);
	const cara = discrete.length || shell ? " CARA_ELEM=CARA," : "";
	const dmg = damageModel(c);
	const fail = mat.models?.failure;
	if (fail && !dmg) warnings.push(`code_aster: o critério de rotura ${FAILURE_LABEL[fail.type]} de ${mat.name} fica só guardado — ${fail.type === "hashin" || fail.type === "puck" ? "é um critério de compósitos" : c.analysis !== "static" || shell || c.bodies?.length ? "o dano só é calculado na estática de sólidos com um corpo" : "sem plasticidade (ou com fluência) a deformação plástica não acumula dano"}`);
	if (dmg) warnings.push(`code_aster: dano ${FAILURE_LABEL[dmg.type]} calculado depois da análise (início de rotura, D ≥ 1) — sem erosão nem amolecimento${dmg.type === "johnson" && (dmg.rows[0][3] || dmg.rows[0][4]) ? "; D4 (taxa) e D5 (temperatura) ignorados" : ""}${dmg.rows.length > 1 && dmg.type !== "tab" ? "; usa só a primeira linha da tabela" : ""}`);
	for (const x of c.bodies?.length ? c.bodies.map((b) => b.material) : [mat]) {
		const ro = radiossOnlyLaws(x.models);
		if (ro) warnings.push(`code_aster: leis só do OpenRadioss ignoradas no material ${x.name} (${ro})`);
		const rest = withoutRadiossLaws(withoutFailure(x.models));
		if (hasModels(creep ? {
			...rest,
			creep: void 0
		} : rest)) warnings.push(`code_aster: as leis avançadas do material ${x.name} (${modelsSummary(rest)}) não são exportadas — usa E = ${x.E} MPa, ν = ${x.nu} e a cedência; para as usar escolha o CalculiX`);
	}
	const trac = plas && (c.bodies?.length ? c.bodies.map((b) => b.material) : [mat]).some((x) => x.plasticCurve?.length);
	const material = (name, m2) => {
		if (plas && !(m2.yield > 0)) throw new Error(`Plasticidade: o material ${m2.name} não tem tensão de cedência`);
		let plast = plas ? `, ECRO_LINE=_F(D_SIGM_EPSI=${num(m2.tangent ?? 0)}, SY=${num(m2.yield)})` : "";
		if (trac) {
			const Et = m2.tangent ?? 0, s2 = m2.yield + m2.E * Et / (m2.E - Et);
			const pts = m2.plasticCurve?.length ? m2.plasticCurve : [[m2.yield, 0], [s2, 1]];
			const tr = `TR${name.slice(3)}`;
			C.push(`${tr} = DEFI_FONCTION(NOM_PARA='EPSI', VALE=(${pts.flatMap(([s, ep]) => [num(ep + s / m2.E), num(s)]).join(", ")}), PROL_DROITE='${m2.plasticCurve?.length ? "CONSTANT" : "LINEAIRE"}')`);
			plast = `, TRACTION=_F(SIGM=${tr})`;
		}
		const damp = c.dynamic && (c.dynamic.alpha || c.dynamic.beta) ? `, AMOR_ALPHA=${num(c.dynamic.beta)}, AMOR_BETA=${num(c.dynamic.alpha)}` : "";
		const alpha = tField ? `, ALPHA=${num(m2.alpha ?? 0)}` : "";
		let lem = "";
		if (creep) {
			const cr = m2.models?.creep, row = cr?.rows[0];
			if (!cr || !row) throw new Error(`code_aster: o material ${m2.name} não tem lei de fluência (Norton)`);
			const why = m2.models && creepBlocker(m2.models);
			if (why) throw new Error(`code_aster: o material ${m2.name} ${why}`);
			if (cr.temperature || cr.rows.length !== 1 || (row[2] ?? 0) !== 0) throw new Error(`code_aster: a fluência só passa com Norton de uma linha, m = 0 e sem temperatura (material ${m2.name}; use o CalculiX)`);
			const [A, n] = row;
			if (!(A > 0) || !(n > 0)) throw new Error(`code_aster: Norton do material ${m2.name} com A ou n não positivos`);
			lem = `, LEMAITRE=_F(N=${num(n)}, UN_SUR_K=${num(A ** (1 / n))}, UN_SUR_M=0.)`;
		}
		C.push(`${name} = DEFI_MATERIAU(ELAS=_F(E=${num(m2.E)}, NU=${num(m2.nu)}, RHO=${num(m2.density * 1e-9)}${alpha}${damp})${plast}${lem})`);
	};
	const tField = c.loads.find((l) => l.kind === "thermalField");
	let varc = "";
	if (tField) {
		const T = thermalFieldAt(tField);
		C.push("CHT = CREA_CHAMP(OPERATION='AFFE', TYPE_CHAM='NOEU_TEMP_R', MAILLAGE=MA, AFFE=_F(TOUT='OUI', NOM_CMP='TEMP', VALE=0.))");
		const vals = nodeOrder.map((n) => num(T(m.nodes.get(n))));
		C.push("CHT.setValues([");
		for (let k = 0; k < vals.length; k += 8) C.push(`  ${vals.slice(k, k + 8).join(", ")},`);
		C.push("])");
		varc = `, AFFE_VARC=_F(TOUT='OUI', NOM_VARC='TEMP', CHAM_GD=CHT, VALE_REF=${num(tField.tRef)})`;
	}
	if (c.bodies?.length) {
		c.bodies.forEach((b, k) => material(`MAT${k + 1}`, b.material));
		C.push(`CM = AFFE_MATERIAU(MAILLAGE=MA, AFFE=(${c.bodies.map((b, k) => `_F(GROUP_MA='${b.group}', MATER=MAT${k + 1})`).join(", ")},)${varc})`);
	} else {
		material("MAT", mat);
		C.push(`CM = AFFE_MATERIAU(MAILLAGE=MA, AFFE=_F(TOUT='OUI', MATER=MAT)${varc})`);
	}
	const ddl = [], ddlAmp = [], ddlVel = [], force = [], pres = [], nodal = [];
	let pf = 0;
	let grav = "";
	for (const ld of c.loads) switch (ld.kind) {
		case "fixed":
			ddl.push(`_F(GROUP_NO='${ld.group}', DX=0., DY=0., DZ=0.${shell ? ", DRX=0., DRY=0., DRZ=0." : ""})`);
			break;
		case "displacement": {
			if (c.dynamic && ld.velocity) {
				const zero = ld.u.map((u, k) => u === 0 ? `D${"XYZ"[k]}=0.` : "").filter(Boolean);
				const vel = ld.u.map((u, k) => u ? `D${"XYZ"[k]}=${num(u * 1e3)}` : "").filter(Boolean);
				if (zero.length) ddl.push(`_F(GROUP_NO='${ld.group}', ${zero.join(", ")})`);
				if (vel.length) ddlVel.push(`_F(GROUP_NO='${ld.group}', ${vel.join(", ")})`);
				break;
			}
			const comps = ld.u.map((u, k) => u === null ? "" : `D${"XYZ"[k]}=${num(u)}`).filter(Boolean);
			if (comps.length) ((c.dynamic || nl) && ld.u.some((u) => u !== null && u !== 0) ? ddlAmp : ddl).push(`_F(GROUP_NO='${ld.group}', ${comps.join(", ")})`);
			break;
		}
		case "force": {
			if (c.edgeGroups?.[ld.group]) {
				const en = edgeNodes[ld.group];
				if (!en?.length) {
					warnings.push(`Força no grupo ${ld.group} sem comprimento`);
					break;
				}
				for (const { group, w } of en) nodal.push(`_F(GROUP_NO='${group}', FX=${num(w * ld.f[0])}, FY=${num(w * ld.f[1])}, FZ=${num(w * ld.f[2])})`);
				break;
			}
			const A = areas[ld.group];
			if (!(A > 0)) {
				warnings.push(`Força no grupo ${ld.group} sem área`);
				break;
			}
			force.push(`_F(GROUP_MA='${ld.group}', FX=${num(ld.f[0] / A)}, FY=${num(ld.f[1] / A)}, FZ=${num(ld.f[2] / A)})`);
			break;
		}
		case "pointForce": {
			const pn = pointNodes(c, m, nodeOrder)[pf++];
			if (!pn || pn.node < 0) {
				warnings.push("Força pontual sem nó da malha");
				break;
			}
			nodal.push(`_F(GROUP_NO='PF${pf}', FX=${num(ld.f[0])}, FY=${num(ld.f[1])}, FZ=${num(ld.f[2])})`);
			warnings.push(`Força pontual aplicada no nó ${pn.node}, a ${pn.dist.toFixed(2)} mm do ponto pedido: tensões locais irreais, só a resposta global é válida`);
			break;
		}
		case "pressure":
			pres.push(`_F(GROUP_MA='${ld.group}', PRES=${num(ld.p)})`);
			break;
		case "gravity": {
			const g = Math.hypot(...ld.g);
			if (g > 0) grav = `PESANTEUR=_F(GRAVITE=${num(g)}, DIRECTION=(${ld.g.map((x) => num(x / g)).join(", ")})${masses.length ? ", GROUP_MA='SOLID'" : ""})`;
			if (g > 0) for (const x of masses) nodal.push(`_F(GROUP_NO='${x.nodes}', FX=${num(x.m * ld.g[0])}, FY=${num(x.m * ld.g[1])}, FZ=${num(x.m * ld.g[2])})`);
			break;
		}
		case "spring":
		case "mass":
		case "coupling":
		case "thermalField": break;
		default: warnings.push(`code_aster: condição "${ld.kind}" ignorada (térmica)`);
	}
	if (!ddl.length && !springs.length) warnings.push("Sem apoios: o modelo pode ter movimento de corpo rígido");
	const ties = (c.ties ?? []).filter((t) => t.masterBody).map((t) => `_F(GROUP_MA_MAIT='${t.masterBody}', GROUP_NO_ESCL='${t.slave}_L')`);
	const bcParts = [ddl.length && `DDL_IMPO=(${ddl.join(", ")},)`, ties.length && `LIAISON_MAIL=(${ties.join(", ")},)`].filter(Boolean);
	if (!bcParts.length && !springs.length && !ddlAmp.length && !ddlVel.length && !c.dynamic) throw new Error("code_aster: o estudo não tem apoios nem ligações");
	const hasBc = bcParts.length > 0;
	if (hasBc) C.push(`BC = AFFE_CHAR_MECA(MODELE=MO, ${bcParts.join(", ")})`);
	const chParts = [
		force.length && `FORCE_FACE=(${force.join(", ")},)`,
		nodal.length && `FORCE_NODALE=(${nodal.join(", ")},)`,
		pres.length && `PRES_REP=(${pres.join(", ")},)`,
		grav
	].filter(Boolean);
	const hasCh = chParts.length > 0 && (c.analysis === "static" || c.analysis === "dynamic");
	if (hasCh) C.push(`CH = AFFE_CHAR_MECA(MODELE=MO, ${chParts.join(", ")})`);
	if (ddlAmp.length) C.push(`BCA = AFFE_CHAR_MECA(MODELE=MO, DDL_IMPO=(${ddlAmp.join(", ")},))`);
	if (ddlVel.length) C.push(`BCV = AFFE_CHAR_MECA(MODELE=MO, DDL_IMPO=(${ddlVel.join(", ")},))`);
	const supports = c.loads.flatMap((ld) => ld.kind === "fixed" || ld.kind === "displacement" ? [`'${ld.group}'`] : []);
	if (c.dynamic) {
		const D = c.dynamic;
		const dt = D.dt ?? stableIncrement(m, c.bodies?.length ? c.bodies.map((b) => ({
			group: b.group,
			...b.material
		})) : [{
			group: "SOLID",
			...c.material
		}]).dt;
		const n = Math.ceil(D.duration / dt - 1e-9), every = Math.max(1, Math.round(n / D.frames));
		const vale = D.amplitude.flatMap(([t, v]) => [num(t), num(v)]);
		C.push(`F1 = DEFI_FONCTION(NOM_PARA='INST', VALE=(${vale.join(", ")}), PROL_DROITE='CONSTANT', PROL_GAUCHE='CONSTANT')`);
		if (ddlVel.length) C.push(`F2 = DEFI_FONCTION(NOM_PARA='INST', VALE=(${amplitudeIntegral(D.amplitude, D.duration).flatMap(([t, v]) => [num(t), num(v)]).join(", ")}), PROL_DROITE='LINEAIRE', PROL_GAUCHE='CONSTANT')`);
		C.push(`LR = DEFI_LIST_REEL(DEBUT=0., INTERVALLE=_F(JUSQU_A=${num(D.duration)}, NOMBRE=${n}))`);
		const excit = [
			hasBc && "_F(CHARGE=BC)",
			hasCh && "_F(CHARGE=CH, FONC_MULT=F1)",
			ddlAmp.length && "_F(CHARGE=BCA, FONC_MULT=F1)",
			ddlVel.length && "_F(CHARGE=BCV, FONC_MULT=F2)"
		].filter(Boolean).join(", ");
		const schema = explicit ? "SCHEMA='DIFF_CENT', FORMULATION='ACCELERATION'" : "SCHEMA='NEWMARK', FORMULATION='DEPLACEMENT'";
		if (D.v0) C.push(`V0 = CREA_CHAMP(TYPE_CHAM='NOEU_DEPL_R', OPERATION='AFFE', MODELE=MO, AFFE=_F(TOUT='OUI', NOM_CMP=('DX', 'DY', 'DZ'), VALE=(${D.v0.map((v) => num(v * 1e3)).join(", ")})))`);
		C.push(`RES = DYNA_NON_LINE(MODELE=MO, CHAM_MATER=CM,${cara}${explicit ? " MASS_DIAG='OUI'," : ""}${excit ? ` EXCIT=(${excit},),` : ""}${D.v0 ? " ETAT_INIT=_F(VITE=V0)," : ""} COMPORTEMENT=_F(RELATION='${plas ? trac ? "VMIS_ISOT_TRAC" : "VMIS_ISOT_LINE" : "ELAS"}', DEFORMATION='PETIT', TOUT='OUI'), INCREMENT=_F(LIST_INST=LR), SCHEMA_TEMPS=_F(${schema}), ARCHIVAGE=_F(PAS_ARCH=${every}))`);
	} else if (c.analysis === "modal") C.push(`ASSEMBLAGE(MODELE=MO, CHAM_MATER=CM,${cara}${hasBc ? " CHARGE=BC," : ""} NUME_DDL=CO('NU'), MATR_ASSE=(_F(MATRICE=CO('K'), OPTION='RIGI_MECA'), _F(MATRICE=CO('M'), OPTION='MASS_MECA')))`, `RES = CALC_MODES(MATR_RIGI=K, MATR_MASS=M, OPTION='PLUS_PETITE', CALC_FREQ=_F(NMAX_FREQ=${c.modes + 3}), VERI_MODE=_F(STURM='NON'))`, `_FQ = sorted(RES.getAccessParameters()['FREQ'])[:${c.modes}]`, "_BAND = (max(0., _FQ[0] * 0.995), _FQ[-1] * 1.005)", "_NB = INFO_MODE(MATR_RIGI=K, MATR_MASS=M, TYPE_MODE='DYNAMIQUE', FREQ=_BAND)['NB_MODE', 1]", "_NC = len([f for f in RES.getAccessParameters()['FREQ'] if _BAND[0] <= f <= _BAND[1]])", "if _NB > _NC: raise ValueError('Sturm: ha %d modos entre %g e %g Hz e so foram calculados %d' % (_NB, _BAND[0], _BAND[1], _NC))", "TF = RECU_TABLE(CO=RES, NOM_PARA=('FREQ',))", "IMPR_TABLE(TABLE=TF, UNITE=40, FORMAT='TABLEAU')");
	else if (!nl) {
		const excit = [hasBc && "_F(CHARGE=BC)", hasCh && "_F(CHARGE=CH)"].filter(Boolean).join(", ");
		C.push(`RES = MECA_STATIQUE(MODELE=MO, CHAM_MATER=CM,${cara} EXCIT=(${excit},))`);
	} else {
		const rel = creep ? "LEMAITRE" : nl.plasticity ? trac ? "VMIS_ISOT_TRAC" : "VMIS_ISOT_LINE" : "ELAS";
		const t1 = creep ? creep.dtMin : 1;
		const hold = creep ? `, _F(JUSQU_A=${num(t1 + creep.time)}, NOMBRE=${Math.max(Math.ceil(creep.time / creep.dtMax), Math.min(Math.ceil(creep.time / creep.dt0), 200))})` : "";
		const def = nl.geometry ? nl.plasticity ? "GDEF_LOG" : "GREEN_LAGRANGE" : "PETIT";
		C.push(creep ? `RAMPE = DEFI_FONCTION(NOM_PARA='INST', VALE=(0., 0., ${num(t1)}, 1., ${num(t1 + creep.time)}, 1.))` : "RAMPE = DEFI_FONCTION(NOM_PARA='INST', VALE=(0., 0., 1., 1.))", `LR = DEFI_LIST_REEL(DEBUT=0., INTERVALLE=(_F(JUSQU_A=${num(t1)}, NOMBRE=${nl.increments})${hold},))`, "LINST = DEFI_LIST_INST(DEFI_LIST=_F(LIST_INST=LR), ECHEC=_F(EVENEMENT='ERREUR', ACTION='DECOUPE', SUBD_METHODE='MANUEL', SUBD_PAS=4, SUBD_NIVEAU=5))", `RES = STAT_NON_LINE(MODELE=MO, CHAM_MATER=CM, EXCIT=(${[
			hasBc && "_F(CHARGE=BC)",
			hasCh && "_F(CHARGE=CH, FONC_MULT=RAMPE)",
			ddlAmp.length && "_F(CHARGE=BCA, FONC_MULT=RAMPE)"
		].filter(Boolean).join(", ")},), COMPORTEMENT=_F(RELATION='${rel}', DEFORMATION='${def}', TOUT='OUI'), INCREMENT=_F(LIST_INST=LINST), NEWTON=_F(REAC_ITER=1), CONVERGENCE=_F(ITER_GLOB_MAXI=25))`);
	}
	const solidOnly = discrete.length ? " GROUP_MA='SOLID'," : "";
	if (shell && c.analysis === "static") {
		C.push(`RES = CALC_CHAMP(reuse=RES, RESULTAT=RES, CONTRAINTE=('SIGM_ELNO',), FORCE=('REAC_NODA',))`);
		for (const [r, niv] of [["RSUP", "SUP"], ["RINF", "INF"]]) C.push(`${r} = POST_CHAMP(RESULTAT=RES,${solidOnly} EXTR_COQUE=_F(NOM_CHAM=('SIGM_ELNO',), NUME_COUCHE=1, NIVE_COUCHE='${niv}'))`, `${r} = CALC_CHAMP(reuse=${r}, RESULTAT=${r}, CRITERES=('SIEQ_ELNO', 'SIEQ_NOEU',))`);
	} else if (c.analysis === "static") C.push(`RES = CALC_CHAMP(reuse=RES, RESULTAT=RES,${solidOnly} CONTRAINTE=('SIGM_NOEU',), CRITERES=('SIEQ_NOEU',), FORCE=('REAC_NODA',)${plas || creep ? ", VARI_INTERNE=('VARI_NOEU',)" : ""})`);
	else if (c.dynamic) C.push(`RES = CALC_CHAMP(reuse=RES, RESULTAT=RES,${solidOnly} CONTRAINTE=('SIGM_NOEU',), CRITERES=('SIEQ_NOEU',)${plas ? ", VARI_INTERNE=('VARI_NOEU',)" : ""})`);
	const orders = c.analysis === "modal" ? `NUME_ORDRE=(${Array.from({ length: c.modes }, (_, i) => i + 1).join(", ")},)` : "TOUT_ORDRE='OUI'";
	C.push(`TU = POST_RELEVE_T(ACTION=_F(OPERATION='EXTRACTION', INTITULE='U', RESULTAT=RES, NOM_CHAM='DEPL', GROUP_NO='NALL', NOM_CMP=('DX', 'DY', 'DZ'), ${orders}))`, "IMPR_TABLE(TABLE=TU, UNITE=38, FORMAT='TABLEAU')");
	if (c.analysis === "static" || c.dynamic) {
		if (shell) for (const [r, u] of [["RSUP", 39], ["RINF", 43]]) C.push(`T${r} = POST_RELEVE_T(ACTION=_F(OPERATION='EXTRACTION', INTITULE='VM', RESULTAT=${r}, NOM_CHAM='SIEQ_NOEU', GROUP_NO='NALL', NOM_CMP=('VMIS',), TOUT_ORDRE='OUI'))`, `IMPR_TABLE(TABLE=T${r}, UNITE=${u}, FORMAT='TABLEAU')`);
		else C.push("TS = POST_RELEVE_T(ACTION=_F(OPERATION='EXTRACTION', INTITULE='VM', RESULTAT=RES, NOM_CHAM='SIEQ_NOEU', GROUP_NO='NALL', NOM_CMP=('VMIS',), TOUT_ORDRE='OUI'))", "IMPR_TABLE(TABLE=TS, UNITE=39, FORMAT='TABLEAU')");
		if (!shell && !c.dynamic) C.push("TG = POST_RELEVE_T(ACTION=_F(OPERATION='EXTRACTION', INTITULE='SG', RESULTAT=RES, NOM_CHAM='SIGM_NOEU', GROUP_NO='NALL', NOM_CMP=('SIXX', 'SIYY', 'SIZZ', 'SIXY', 'SIYZ', 'SIXZ'), TOUT_ORDRE='OUI'))", "IMPR_TABLE(TABLE=TG, UNITE=44, FORMAT='TABLEAU')");
		if (supports.length && !c.dynamic) C.push(`TR = POST_RELEVE_T(ACTION=_F(OPERATION='EXTRACTION', INTITULE='R', RESULTAT=RES, NOM_CHAM='REAC_NODA', GROUP_NO=(${supports.join(", ")},), RESULTANTE=('DX', 'DY', 'DZ'), TOUT_ORDRE='OUI'))`, "IMPR_TABLE(TABLE=TR, UNITE=41, FORMAT='TABLEAU')");
		if (plas || creep) C.push("TP = POST_RELEVE_T(ACTION=_F(OPERATION='EXTRACTION', INTITULE='P', RESULTAT=RES, NOM_CHAM='VARI_NOEU', GROUP_NO='NALL', NOM_CMP=('V1',), TOUT_ORDRE='OUI'))", "IMPR_TABLE(TABLE=TP, UNITE=42, FORMAT='TABLEAU')");
	}
	C.push(`IMPR_RESU(FORMAT='MED', UNITE=80, RESU=_F(RESULTAT=RES${shell ? ", NOM_CHAM='DEPL'" : ""}))`, "FIN()");
	return {
		files: {
			"mesh.mail": mail,
			"job.comm": C.join("\n") + "\n",
			"job.export": [
				"P actions make_etude",
				"P time_limit 1800",
				"P memory_limit 4096",
				"P ncpus 1",
				"P mpi_nbcpu 1",
				"P mode interactif",
				"F comm job.comm D 1",
				"F mail mesh.mail D 20",
				"F mess job.mess R 6",
				"F resu job.resu R 8",
				"F rmed job.rmed R 80",
				"F libr u.tab R 38",
				"F libr vm.tab R 39",
				"F libr freq.tab R 40",
				"F libr reac.tab R 41",
				"F libr peeq.tab R 42",
				"F libr vm2.tab R 43",
				"F libr sig.tab R 44"
			].join("\n") + "\n"
		},
		nodeOrder,
		warnings
	};
}
/** Tabela de IMPR_TABLE (FORMAT='TABLEAU'): linhas de comentário com "#", cabeçalho e valores. */
function parseAsterTable(text) {
	const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
	if (!lines.length) return [];
	const head = lines[0].split(/\s+/);
	return lines.slice(1).map((l) => {
		const v = l.split(/\s+/);
		return Object.fromEntries(head.map((h, i) => [h, v[i] ?? ""]));
	}).filter((r) => Object.keys(r).length === head.length);
}
/** Tag Gmsh de um nó da tabela: nome "N<tag>" ou, nas versões que numeram, o índice (1…) na ordem escrita. */
const asterNode = (s, order) => /^N\d+$/.test(s) ? Number(s.slice(1)) : order[Number(s) - 1];
/** Resultado (mesmo formato do CalculiX) a partir das tabelas escritas pelo .comm deste adaptador. */
function asterResult(c, m, t, nodeOrder) {
	const nodal = (text, name, cols) => {
		const byOrder = /* @__PURE__ */ new Map();
		for (const row of parseAsterTable(text ?? "")) {
			const ord = Number(row.NUME_ORDRE ?? 1);
			if (c.nonlinear && c.analysis === "static" && Number(row.INST) === 0) continue;
			let b = byOrder.get(ord);
			if (!b) {
				b = {
					name,
					value: c.analysis === "static" && c.nonlinear || c.dynamic ? Number(row.INST ?? 1) : ord,
					components: cols,
					data: /* @__PURE__ */ new Map()
				};
				byOrder.set(ord, b);
			}
			const tag = asterNode(row.NOEUD ?? "", nodeOrder);
			if (tag !== void 0) b.data.set(tag, cols.map((k) => Number(row[k])));
		}
		return [...byOrder].sort((a, b) => a[0] - b[0]).map(([, b]) => b);
	};
	const vm = nodal(t.vm, "VMIS", ["VMIS"]);
	nodal(t.vm2, "VMIS", ["VMIS"]).forEach((b2, i) => {
		const b = vm[i];
		if (!b) {
			vm[i] = b2;
			return;
		}
		for (const [n, v] of b2.data) if (!((b.data.get(n)?.[0] ?? -Infinity) >= v[0])) b.data.set(n, v);
	});
	const blocks = [
		...nodal(t.u, "DISP", [
			"DX",
			"DY",
			"DZ"
		]),
		...vm,
		...nodal(t.sig, "STRESS", [
			"SIXX",
			"SIYY",
			"SIZZ",
			"SIXY",
			"SIYZ",
			"SIXZ"
		]),
		...nodal(t.peeq, "PE", ["V1"])
	];
	const frequencies = parseAsterTable(t.freq ?? "").map((r) => Number(r.FREQ)).filter(Number.isFinite).slice(0, c.modes);
	const reactionHistory = parseAsterTable(t.reac ?? "").map((r) => ({
		time: c.nonlinear ? Number(r.INST ?? 1) : 1,
		f: [
			Number(r.DX),
			Number(r.DY),
			Number(r.DZ)
		]
	})).filter((r) => r.f.every(Number.isFinite) && !(c.nonlinear && r.time === 0));
	const dmg = damageModel(c);
	if (dmg) blocks.push(...damageBlocks(dmg, blocks.filter((b) => b.name === "STRESS"), blocks.filter((b) => b.name === "PE")));
	const res = femResultFrom(c, m, blocks, {
		frequencies,
		buckling: [],
		reactions: reactionHistory.length ? [reactionHistory.at(-1).f] : [],
		reactionHistory
	});
	if (dmg) res.hypotheses.push(dmg.type === "maxStress" ? `Dano de tensão máxima: D = máx. no histórico de σ1/σmax (σmax = ${dmg.rows[0][0]} MPa), calculado depois da análise` : `Dano dúctil ${FAILURE_LABEL[dmg.type]} sem acoplamento: D = Σ Δεp/εf(η), η = σm/σeq nos nós, calculado depois da análise — indica o início de rotura (D ≥ 1), sem erosão nem amolecimento`);
	return {
		...res,
		hypotheses: [...res.hypotheses, "Calculado com o code_aster (EDF, GPL-3.0); adaptador verificado com o code_aster 18.1 nos casos analíticos de referência (consola, pressão, modal, plasticidade uniaxial, elástica, montagem colada, placa em casca)"]
	};
}
/** Critério de rotura que este adaptador pós-processa (estática de sólidos, um corpo; dúcteis só com plasticidade sem fluência). */
function damageModel(c) {
	const f = c.material.models?.failure;
	if (!f?.rows?.length || c.analysis !== "static" || c.shell || c.bodies?.length) return void 0;
	if (f.type === "maxStress") return f;
	if (f.type === "hashin" || f.type === "puck") return void 0;
	return c.nonlinear?.plasticity && !c.nonlinear.creep ? f : void 0;
}
/** Maior tensão principal de [xx, yy, zz, xy, yz, xz] (valores próprios analíticos da matriz simétrica). */
function principalMax(s) {
	const [xx, yy, zz, xy, yz, xz] = s;
	const p1 = xy * xy + yz * yz + xz * xz;
	if (p1 === 0) return Math.max(xx, yy, zz);
	const q = (xx + yy + zz) / 3;
	const p = Math.sqrt(((xx - q) ** 2 + (yy - q) ** 2 + (zz - q) ** 2 + 2 * p1) / 6);
	if (p === 0) return q;
	const a = (xx - q) / p, b = (yy - q) / p, d = (zz - q) / p, e = xy / p, f = yz / p, g = xz / p;
	const r = Math.min(1, Math.max(-1, (a * (b * d - f * f) - e * (e * d - f * g) + g * (e * f - b * g)) / 2));
	return q + 2 * p * Math.cos(Math.acos(r) / 3);
}
/** Deformação de rotura εf em função da triaxialidade η (primeira linha da tabela; tab interpola entre linhas). */
function fractureStrain(f, eta) {
	const r = f.rows[0];
	if (f.type === "johnson") return r[0] + r[1] * Math.exp(r[2] * eta);
	const pts = f.type === "tab" ? f.rows.map((x) => [x[0], x[1]]).sort((x, y) => x[0] - y[0]) : [
		[-1 / 3, r[0]],
		[0, r[1]],
		[1 / 3, r[2]],
		[1 / Math.sqrt(3), r[3]],
		[2 / 3, r[4]]
	];
	if (eta <= pts[0][0]) return pts[0][1];
	for (let i = 1; i < pts.length; i++) if (eta <= pts[i][0]) {
		const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
		return x1 === x0 ? y1 : y0 + (y1 - y0) * (eta - x0) / (x1 - x0);
	}
	return pts.at(-1)[1];
}
/**
* Dano nos nós, sem acoplamento (o "início de dano" do Abaqus): dúcteis D = Σ Δεp/εf(η) ao longo dos incrementos,
* com η = σm/σeq; tensão máxima D = máx. de σ1/σmax. Devolve um bloco "DANO" (componente D) com o valor do último passo.
*/
function damageBlocks(f, sig, pe) {
	if (!sig.length) return [];
	const D = /* @__PURE__ */ new Map();
	if (f.type === "maxStress") {
		const smax = f.rows[0][0];
		for (const b of sig) for (const [n, s] of b.data) D.set(n, Math.max(D.get(n) ?? 0, principalMax(s) / smax));
	} else {
		const peAt = new Map(pe.map((b) => [b.value, b]));
		const prev = /* @__PURE__ */ new Map();
		for (const b of sig) {
			const p = peAt.get(b.value);
			if (!p) continue;
			for (const [n, s] of b.data) {
				const v1 = p.data.get(n)?.[0];
				if (v1 === void 0 || !Number.isFinite(v1)) continue;
				const dp = Math.max(0, v1 - (prev.get(n) ?? 0));
				prev.set(n, v1);
				const [xx, yy, zz, xy, yz, xz] = s;
				const sm = (xx + yy + zz) / 3;
				const seq = Math.sqrt(.5 * ((xx - yy) ** 2 + (yy - zz) ** 2 + (zz - xx) ** 2) + 3 * (xy * xy + yz * yz + xz * xz));
				const ef = fractureStrain(f, seq > 0 ? sm / seq : 0);
				D.set(n, (D.get(n) ?? 0) + (dp > 0 && ef > 0 ? dp / ef : 0));
			}
		}
	}
	return D.size ? [{
		name: "DANO",
		value: sig.at(-1).value,
		components: ["D"],
		data: new Map([...D].map(([n, d]) => [n, [d]]))
	}] : [];
}
// tools/cad-runner-fem.ts
/** Confere os grupos da malha com as faces do CAD (centroide médio dos triângulos de cada grupo). */
function checkGroups(c, m) {
	const out = [];
	const diag = Math.hypot(...c.bbox.max.map((x, i) => x - c.bbox.min[i]));
	for (const [name, tags] of Object.entries(c.groups)) {
		const faces = c.faces.filter((f) => tags.includes(f.tag));
		const A = faces.reduce((s, f) => s + f.area, 0);
		if (!(A > 0)) {
			out.push(`Grupo ${name}: as faces do CAD não têm área (tags ${tags.join(", ")}) — refaça o grupo`);
			continue;
		}
		const want = [
			0,
			1,
			2
		].map((k) => faces.reduce((s, f) => s + f.center[k] * f.area, 0) / A);
		let a = 0;
		const got = [
			0,
			0,
			0
		];
		for (const { type, nodes } of elementsOf(faceBlocks(m, name))) {
			const P = nodes.map((t) => m.nodes.get(t));
			const fi = faceIntegrals(type, P);
			a += fi.area;
			fi.nodal.forEach((w, i) => {
				for (let q = 0; q < 3; q++) got[q] += w * P[i][q];
			});
		}
		if (!a) {
			out.push(`Grupo ${name}: sem faces na malha`);
			continue;
		}
		const d = Math.hypot(...got.map((x, q) => x / a - want[q]));
		if (d > .02 * diag || Math.abs(a - A) > .05 * A) out.push(`Grupo ${name}: a malha não corresponde às faces do CAD (desvio ${d.toFixed(2)} mm, área ${a.toFixed(1)} vs ${A.toFixed(1)} mm²)`);
	}
	for (const name of Object.keys(c.edgeGroups ?? {})) {
		let len = 0;
		for (const { type, nodes } of elementsOf(edgeBlocks(m, name))) len += lineIntegrals(type, nodes.map((t) => m.nodes.get(t))).length;
		const L = c.edgeLength?.[name];
		if (!len) out.push(`Grupo ${name}: sem linhas na malha`);
		else if (L && Math.abs(len - L) > .05 * L) out.push(`Grupo ${name}: a malha não corresponde às arestas do CAD (comprimento ${len.toFixed(1)} vs ${L.toFixed(1)} mm)`);
	}
	for (const b of c.bodies ?? []) {
		const lo = [
			Infinity,
			Infinity,
			Infinity
		], hi = [
			-Infinity,
			-Infinity,
			-Infinity
		];
		for (const bl of physicalBlocks(m, b.group)) for (const t of bl.conn) {
			const p = m.nodes.get(t);
			for (let q = 0; q < 3; q++) {
				lo[q] = Math.min(lo[q], p[q]);
				hi[q] = Math.max(hi[q], p[q]);
			}
		}
		const dev = Math.max(...[
			0,
			1,
			2
		].map((q) => Math.max(Math.abs(lo[q] - b.bbox.min[q]), Math.abs(hi[q] - b.bbox.max[q]))));
		if (!Number.isFinite(dev) || dev > .02 * diag) out.push(`Corpo ${b.name} (${b.group}): o volume da malha não corresponde ao corpo do CAD`);
	}
	for (const cv of c.mesh.curves ?? []) {
		const box = m.entityBox.get(`1:${cv.tag}`);
		if ((box ? Math.max(...[
			0,
			1,
			2
		].map((q) => Math.max(Math.abs(box[q] - cv.box.min[q]), Math.abs(box[q + 3] - cv.box.max[q])))) : Infinity) > .001 * diag + 1e-6) {
			out.push(`Aresta ${cv.tag}: a curva do Gmsh não corresponde à aresta do CAD (numeração diferente) — as seeds não podem ser aplicadas`);
			break;
		}
	}
	return out;
}
/**
* Traduz os erros habituais do `log.gmsh` para uma mensagem legível (com as superfícies em causa);
* `null` se não reconhecer nada. As faces do Gmsh têm a numeração do núcleo (o BREP é o mesmo).
*/
function gmshError(logText) {
	const errs = logText.split(/\r?\n/).filter((l) => /^Error\s*:/.test(l)).map((l) => l.replace(/^Error\s*:\s*/, "").trim()).filter((l) => /[a-z0-9]/i.test(l) && !/^(mesh generation error summary|\d+ (error|warning)s?\b.*|check the full log.*)$/i.test(l));
	if (!errs.length) return null;
	const all = errs.join("\n");
	const faces = [...new Set([...all.matchAll(/surface\s+(\d+)/gi)].map((m) => Number(m[1])))].sort((a, b) => a - b);
	const where = faces.length ? ` (faces ${faces.join(", ")})` : "";
	if (/requires Netgen/i.test(all)) return "O Gmsh falhou: o algoritmo Frontal 3D não está disponível nesta instalação (precisa do Netgen).";
	if (/self[- ]?intersect|intersecting facets|overlapping facets|PLC Error|invalid PLC/i.test(all)) return `A superfície da peça intersecta-se a si própria ou tem faces sobrepostas${where}. Reveja arredondamentos/furos tangentes ou faces coincidentes.`;
	if (/boundary recovery|could not recover/i.test(all)) return `O gerador 3D não conseguiu respeitar a malha das faces${where}. Normalmente é uma face muito fina ou um ângulo muito agudo; tente um tamanho de elemento menor nessa zona.`;
	if (/impossible to mesh periodic surface|not forming a closed loop/i.test(all)) return `Não foi possível malhar faces curvas fechadas (cilindros, cones ou toros)${where}: a malha das arestas não fecha à volta delas. Tente um tamanho de elemento menor ou mais pontos por curvatura.`;
	if (/no (volume|elements) in|not closed|unable to recover the volume|no tetrahedra/i.test(all)) return `A geometria não forma um volume fechado${where}. Verifique se o sólido é estanque (sem faces em falta).`;
	if (/degenerat|small edge|too small|zero length/i.test(all)) return `Há arestas ou faces degeneradas/minúsculas${where}. Remova detalhes muito pequenos ou aumente o tamanho mínimo.`;
	return `O Gmsh falhou: ${errs[errs.length - 1]}`;
}
/**
* Erro se a malha FEM não tiver elementos da dimensão pedida (volume, ou superfície nas cascas): o Gmsh
* às vezes termina sem erro mas sem gerar o volume (p. ex. faces que não fecham depois da reparação),
* e uma malha só de triângulos não pode ser dada como boa.
*/
function requireMeshDim(msh, dim) {
	if (msh.blocks.some((b) => b.dim === dim && b.tags.length > 0)) return;
	throw new Error(dim === 3 ? "O Gmsh terminou sem gerar elementos de volume (só superfície). A geometria provavelmente não fecha um volume estanque ou tem faces que se tocam/sobrepõem." : "O Gmsh terminou sem gerar elementos de superfície.");
}
const ALGO_NAMES = {
	1: "Delaunay",
	4: "Frontal",
	10: "HXT"
};
/**
* Gera a malha com o Gmsh. Ao regenerar tenta em cascata Delaunay → HXT (paralelo) → Frontal sem
* otimização de ordem 2 → (FEM) com reparação OCC, cada tentativa com limite de tempo; a reparação só
* é aceite se os grupos continuarem a bater certo. Devolve a malha lida (FEM) ou `undefined` (SU2).
*/
/** Malha Gmsh com as edições de nós/elementos (FemMesh.edits) já aplicadas: pré-visualização, qualidade e solvers veem todos a malha editada. */
async function gmshMesh(c, dir, log, o) {
	const m = await gmshMeshRaw(c, dir, log, o);
	const edits = o.kind === "fem" ? c.mesh.edits ?? [] : [];
	if (!m || !edits.length) return m;
	const r = applyMeshEdits(m, edits);
	for (const n of r.notes) log(`Malha editada: ${n}`);
	return r.msh;
}
async function gmshMeshRaw(c, dir, log, o) {
	const t = tools();
	if (!t.gmsh) throw new Error("Gmsh não encontrado (instale o Gmsh ou defina CAD_GMSH)");
	const geo = join(dir, "mesh.geo");
	const nt = String(Math.max(1, cpus().length));
	const args = (n) => o.kind === "fem" ? [
		"mesh.geo",
		c.shell ? "-2" : "-3",
		"-o",
		"mesh.msh",
		"-nt",
		n
	] : [
		"mesh.geo",
		"-3",
		"-format",
		"su2",
		"-o",
		"mesh.su2",
		"-nt",
		n
	];
	const write = (g) => writeFileSync(geo, o.kind === "fem" ? femGeo(c, {
		...g,
		preview: o.preview
	}) : su2Geo(c, g));
	const read = () => o.kind === "fem" ? parseMsh(readFileSync(join(dir, "mesh.msh"))) : void 0;
	const timeoutSec = jobState.current?.meshTimeout || Number(process.env.CAD_MESH_TIMEOUT) || (o.preview ? 120 : 600);
	if (!o.regenerate && existsSync(geo)) {
		const hxt = /^\s*Mesh\.Algorithm3D\s*=\s*10\s*;/m.test(readFileSync(geo, "utf8"));
		try {
			await run(t.gmsh.path, args(hxt ? nt : "1"), dir, "log.gmsh", log, void 0, { timeoutSec });
		} catch (e) {
			throw e instanceof CancelledError ? e : new Error(gmshError(logOf(dir)) ?? e.message);
		}
		const m = read();
		if (m) requireMeshDim(m, c.shell ? 2 : 3);
		return m;
	}
	const shell = o.kind === "fem" && !!c.shell;
	let attempts = shell ? [{ algorithm3D: 1 }, {
		algorithm3D: 1,
		optimizeHO: false
	}] : [
		{ algorithm3D: 1 },
		{ algorithm3D: 10 },
		{
			algorithm3D: 1,
			optimizeHO: false
		},
		{
			algorithm3D: 4,
			optimizeHO: false
		}
	];
	if (o.kind === "fem") attempts.push({
		algorithm3D: 1,
		optimizeHO: false,
		heal: true
	});
	if (o.preview && !shell) attempts = [{ algorithm3D: 10 }, ...attempts.filter((g) => g.algorithm3D !== 10)];
	if (o.preview) attempts = attempts.filter((g, i) => !attempts.slice(0, i).some((h) => h.algorithm3D === g.algorithm3D && !!h.heal === !!g.heal));
	const start = Date.now();
	const errors = new MeshErrors();
	let last;
	let skipHO = false, triedNoHO = false;
	for (const [k, g] of attempts.entries()) {
		if (skipHO && g.optimizeHO !== false) continue;
		const rescue = skipHO && !triedNoHO && g.optimizeHO === false;
		if (g.optimizeHO === false) triedNoHO = true;
		if (k > 0 && !rescue && Date.now() - start > 2 * timeoutSec * 1e3) {
			log(`Malha: tempo total esgotado, sem mais tentativas.`);
			break;
		}
		write(g);
		log(`Malha: tentativa ${k + 1}/${attempts.length} — ${shell ? "malha de superfície" : ALGO_NAMES[g.algorithm3D ?? 1]}${g.optimizeHO === false ? ", sem otimização de ordem 2" : ""}${g.heal ? ", com reparação da geometria" : ""}`);
		try {
			await run(t.gmsh.path, args(g.algorithm3D === 10 ? nt : "1"), dir, "log.gmsh", log, void 0, { timeoutSec });
			const msh = read();
			if (msh) requireMeshDim(msh, shell ? 2 : 3);
			if (g.heal && msh) {
				const w = checkGroups(c, msh);
				if (w.length) {
					last = /* @__PURE__ */ new Error(`A reparação da geometria alterou as faces das condições:\n${w.join("\n")}`);
					continue;
				}
			}
			if (k > 0) log(`Malha: obtida na tentativa ${k + 1} (${shell ? "malha de superfície" : ALGO_NAMES[g.algorithm3D ?? 1]}).`);
			return msh;
		} catch (e) {
			if (e instanceof CancelledError) throw e;
			last = e;
			errors.add(last.message, gmshError(logOf(dir)));
			if (hoFailed(logOf(dir))) skipHO = true;
			log(`Malha: tentativa ${k + 1} falhou — ${last.message.split("\n")[0]}`);
		}
	}
	throw new Error(errors.best() ?? last?.message ?? "A malha falhou");
}
/** O log do Gmsh mostra que a otimização dos elementos de ordem 2 não atingiu o jacobiano mínimo. */
const hoFailed = (logText) => /Optimization failed|Failed to reach critical value/i.test(logText);
/** Escolhe a mensagem a mostrar depois de todas as tentativas: faces curvas fechadas por malhar (a causa
*  de raiz, que depois aparece como «volume não fechado») > diagnóstico específico do log > «sem elementos
*  de volume» > erro genérico do Gmsh. Em cada categoria fica a primeira ocorrência. */
var MeshErrors = class {
	periodic = null;
	diag = null;
	noDim = null;
	generic = null;
	add(message, d) {
		if (d?.startsWith("Não foi possível malhar faces curvas fechadas")) this.periodic ??= d;
		if (/sem gerar elementos/.test(message)) this.noDim ??= message;
		else if (d?.startsWith("O Gmsh falhou")) this.generic ??= d;
		else if (d) this.diag ??= d;
	}
	best() {
		return this.periodic ?? this.diag ?? this.noDim ?? this.generic;
	}
};
const logOf = (dir) => {
	try {
		return readFileSync(join(dir, "log.gmsh"), "utf8");
	} catch {
		return "";
	}
};
/** Descrição curta dos elementos da malha (resumo). */
const meshKind = (c) => c.shell ? `cascas ${c.mesh.order === 2 ? "S6" : "S3"} (t = ${c.shell.thickness} mm)` : c.mesh.element === "hex" ? `hexaedros ${c.mesh.order === 2 ? "de 20 nós" : "de 8 nós"}${c.mesh.hexMethod === "subdivision" ? " (subdivisão)" : " (estruturados)"}` : `tetraedros de ordem ${c.mesh.order}`;
/** Ficheiro de resultados nativo do solver (MED do code_aster, FRD do CalculiX) para descarregar, até 64 MB. */
function nativeFile(dir, file, name, mime) {
	const p = join(dir, file);
	if (!existsSync(p) || statSync(p).size > 64e6) return [];
	return [{
		name,
		mime,
		base64: readFileSync(p).toString("base64")
	}];
}
/** code_aster: mesma malha Gmsh, malha ASTER + .comm gerados aqui, run_aster com o .export. */
async function runAster(c, dir, log, regenerate) {
	const t = tools();
	if (!t.gmsh) throw new Error("Gmsh não encontrado (https://gmsh.info, ou defina CAD_GMSH)");
	if (!t.code_aster) throw new Error("code_aster (run_aster) não encontrado (https://code-aster.org, ou defina CAD_ASTER)");
	const msh = await gmshMesh(c, dir, log, {
		kind: "fem",
		regenerate
	});
	const warnings = checkGroups(c, msh);
	if (warnings.length) throw new Error(warnings.join("\n"));
	const ac = asterCase(c, msh);
	warnings.push(...ac.warnings);
	for (const [p, text] of Object.entries(ac.files)) writeFileSync(join(dir, p), text);
	await run(t.code_aster.path, ["job.export"], dir, "log.aster", log);
	const rd = (f) => existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : void 0;
	const u = rd("u.tab");
	if (!u) throw new Error(`O code_aster não escreveu os resultados:\n${tail(join(dir, "job.mess"), 30)}`);
	const fem = asterResult(c, msh, {
		u,
		vm: rd("vm.tab"),
		freq: rd("freq.tab"),
		reac: rd("reac.tab"),
		peeq: rd("peeq.tab"),
		vm2: rd("vm2.tab"),
		sig: rd("sig.tab")
	}, ac.nodeOrder);
	const elements = [...elementsOf(solidBlocks(msh, c.bodies))].length;
	return {
		ok: true,
		physics: "fem",
		solver: "code_aster",
		summary: [["Malha", `${ac.nodeOrder.length} nós · ${elements} ${meshKind(c)}`], ...fem.summary],
		warnings,
		fem,
		view: femView(fem),
		metrics: fem.metrics,
		cells: elements,
		log: tail(join(dir, "job.mess")),
		files: nativeFile(dir, "job.rmed", "resultados.med", "application/x-hdf5")
	};
}
/**
* OpenRadioss (OpenCourant): Starter e Engine sobre a malha Gmsh, animações convertidas em VTK pelo
* anim_to_vtk e lidas como blocos nodais (deslocamento, von Mises) para o mesmo resultado dinâmico.
*/
async function runRadioss(c, dir, log, regenerate) {
	const t = tools();
	if (!t.gmsh) throw new Error("Gmsh não encontrado (https://gmsh.info, ou defina CAD_GMSH)");
	const r = t.openradioss;
	if (!r) throw new Error("OpenRadioss/OpenCourant não encontrado (https://github.com/OpenCourant/OpenCourant/releases: descompacte e defina CAD_RADIOSS_DIR)");
	const msh = await gmshMesh(c, dir, log, {
		kind: "fem",
		regenerate
	});
	const warnings = checkGroups(c, msh);
	if (warnings.length) throw new Error(warnings.join("\n"));
	const deck = radiossDeck(c, msh);
	warnings.push(...deck.warnings);
	writeFileSync(join(dir, `${deck.name}_0000.rad`), deck.starter);
	writeFileSync(join(dir, `${deck.name}_0001.rad`), deck.engine);
	const plat = process.platform === "win32" ? "win64" : "linux64";
	const libs = [
		join(r.dir, "extlib", "hm_reader", plat),
		join(r.dir, "extlib", "h3d", "lib", plat),
		...plat === "win64" ? [join(r.dir, "extlib", "intelOneAPI_runtime", "win64")] : []
	];
	const env = {
		RAD_CFG_PATH: join(r.dir, "hm_cfg_files"),
		RAD_H3D_PATH: libs[1],
		OMP_NUM_THREADS: "1",
		KMP_STACKSIZE: "400m",
		OMP_STACKSIZE: "400m",
		...process.platform === "win32" ? { PATH_PREPEND: libs.join(";") } : { LD_LIBRARY_PATH: [...libs, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") }
	};
	await run(r.starter, [
		"-i",
		`${deck.name}_0000.rad`,
		"-np",
		"1",
		"-nt",
		"1"
	], dir, "log.starter", log, env);
	const out0 = existsSync(join(dir, `${deck.name}_0000.out`)) ? readFileSync(join(dir, `${deck.name}_0000.out`), "utf8") : "";
	const nerr = /(\d+)\s+ERROR\(S\)/.exec(out0);
	if (!/(NORMAL TERMINATION|TERMINATION WITH WARNING)/i.test(out0) || !nerr || Number(nerr[1]) > 0) throw new Error(`Starter do OpenRadioss com erros:\n${tail(join(dir, `${deck.name}_0000.out`), 40) || tail(join(dir, "log.starter"), 40)}`);
	for (const w of new Set([...out0.matchAll(/WARNING ID :\s*\d+\r?\n\*\* (.+?)\r?\nDESCRIPTION :[^\n]*\n((?:[^\n]*\S[^\n]*\n)+)/g)].map((m) => `${m[1].trim()}: ${m[2].replace(/\s+/g, " ").trim()}`))) warnings.push(`OpenRadioss (starter) — ${w}`);
	await run(r.engine, [
		"-i",
		`${deck.name}_0001.rad`,
		"-nt",
		"1"
	], dir, "log.engine", log, env);
	const out1 = existsSync(join(dir, `${deck.name}_0001.out`)) ? readFileSync(join(dir, `${deck.name}_0001.out`), "utf8") : "";
	if (!/NORMAL TERMINATION/i.test(out1)) throw new Error(`Engine do OpenRadioss não terminou normalmente:\n${tail(join(dir, `${deck.name}_0001.out`), 40)}`);
	const anims = readdirSync(dir).filter((f) => new RegExp(`^${deck.name}A\\d+$`).test(f)).sort();
	if (!anims.length) throw new Error("O OpenRadioss não escreveu animações");
	const frames = [];
	for (const a of anims) {
		const res = await captureStdout(r.animToVtk, [a], dir, withEnv(env));
		if (res.error || !res.stdout.includes("UNSTRUCTURED_GRID")) throw new Error(`anim_to_vtk falhou em ${a}: ${res.error ? `${res.error}\n` : ""}${(res.stderr || res.stdout).slice(-400)}`);
		frames.push(parseVtk(res.stdout));
	}
	const fem = femResultFrom(c, msh, radiossBlocks(frames), {
		frequencies: [],
		buckling: [],
		reactions: [],
		reactionHistory: []
	});
	const cycles = parseRadiossListing(out1);
	let energies;
	if (r.thToCsv && existsSync(join(dir, `${deck.name}T01`))) {
		const res = await captureStdout(r.thToCsv, [`${deck.name}T01`], dir, withEnv(env));
		const csv = join(dir, `${deck.name}T01.csv`);
		energies = existsSync(csv) ? parseThCsv(readFileSync(csv, "utf8")) : void 0;
		if (!energies) warnings.push(`th_to_csv não produziu as energias do T01${res.error ? ` (${res.error})` : ""} — balanço só do listing`);
	}
	energies ??= listingEnergies(cycles);
	if (energies) fem.energies = energies;
	const checks = radiossEnergyChecks(cycles, energies);
	warnings.push(...checks.warnings);
	return {
		ok: true,
		physics: "fem",
		solver: "OpenRadioss (OpenCourant)",
		summary: [
			["Malha", `${deck.nodes} nós · ${deck.elements} ${meshKind(c)}`],
			["Integração no tempo", `explícita (OpenRadioss), ${cycles.length ? `${cycles[cycles.length - 1].cycle} ciclos, ` : ""}${frames.length} animações`],
			...checks.summary,
			...fem.summary
		],
		warnings,
		fem,
		view: femView(fem),
		metrics: fem.metrics,
		cells: deck.elements,
		log: tail(join(dir, `${deck.name}_0001.out`))
	};
}
/**
* Corre um conversor que escreve o resultado no stdout (anim_to_vtk), sem bloquear o agente: com limite de
* tempo e registado no job, para o Parar e o fecho do agente o poderem matar.
*/
function captureStdout(cmd, args, cwd, env, timeoutSec = jobState.current?.solveTimeout || 600) {
	return new Promise((ok, fail) => {
		const job = jobState.current;
		if (job?.cancelled) {
			fail(new CancelledError(job.cancelled));
			return;
		}
		const p = execFile(cmd, args, {
			cwd,
			env,
			encoding: "utf8",
			maxBuffer: 1 << 30,
			timeout: timeoutSec * 1e3,
			killSignal: "SIGKILL"
		}, (e, stdout, stderr) => {
			if (job?.child === p) job.child = void 0;
			if (job?.cancelled) {
				fail(new CancelledError(job.cancelled));
				return;
			}
			const killed = e && e.killed;
			ok({
				stdout: stdout ?? "",
				stderr: stderr ?? "",
				error: e ? killed ? `não terminou em ${timeoutSec} s` : e.message : void 0
			});
		});
		if (job) job.child = p;
	});
}
/** O ccx pode terminar com o código 0 sem escrever o .frd (ex.: erro no deck que só avisa): diz porquê, com o fim do registo. */
function requireFrd(dir) {
	const f = join(dir, "job.frd");
	if (!existsSync(f)) throw new Error(`O CalculiX terminou sem escrever resultados (job.frd):\n${tail(join(dir, "log.ccx"), 30)}`);
	return readFileSync(f, "utf8");
}
async function runFem(c, dir, log, regenerate) {
	if (c.shell && c.solver === "openradioss") throw new Error("Cascas (S3/S6): só com o CalculiX ou o code_aster nesta versão");
	if (c.solver === "code_aster") return runAster(c, dir, log, regenerate);
	if (c.solver === "openradioss") return runRadioss(c, dir, log, regenerate);
	const t = tools();
	if (!t.gmsh) throw new Error("Gmsh não encontrado (https://gmsh.info, ou defina CAD_GMSH)");
	if (!t.calculix) throw new Error("CalculiX (ccx) não encontrado (http://www.calculix.de, ou defina CAD_CCX)");
	const msh = await gmshMesh(c, dir, log, {
		kind: "fem",
		regenerate
	});
	const warnings = checkGroups(c, msh);
	if (warnings.length) throw new Error(warnings.join("\n"));
	const deck = calculixDeck(c, msh);
	warnings.push(...deck.warnings);
	writeFileSync(join(dir, "job.inp"), deck.inp);
	log(`malha: ${deck.nodes} nós, ${deck.elements} elementos`);
	await run(t.calculix.path, ["-i", "job"], dir, "log.ccx", log, { OMP_NUM_THREADS: process.env.OMP_NUM_THREADS ?? "2" });
	const fem = femResult(c, msh, requireFrd(dir), existsSync(join(dir, "job.dat")) ? readFileSync(join(dir, "job.dat"), "utf8") : "", deck.supportLoad, deck.stepSupport);
	const summary = [["Malha", `${deck.nodes} nós · ${deck.elements} ${meshKind(c)}`], ...fem.summary];
	if (deck.dynamic) {
		summary.splice(1, 0, ["Integração no tempo", `${c.dynamic.scheme === "explicit" ? "explícita" : "implícita"}, passo ${deck.dynamic.dt.toExponential(3)} s${deck.dynamic.stable ? " (estável da malha)" : ""}, ${deck.dynamic.increments} incrementos`]);
		const lg = existsSync(join(dir, "log.ccx")) ? readFileSync(join(dir, "log.ccx"), "utf8") : "";
		const sc = /Scaling factor of time increment:\s*([\d.Ee+-]+)/.exec(lg);
		if (/Selective Mass Scaling is active/.test(lg) || sc && Number(sc[1]) > 1.0001) warnings.push(`O passo pedido passa o limite de estabilidade: o CalculiX escalou a massa (fator ${sc?.[1] ?? "?"} no passo) — os modos altos ficam alterados; deixe o passo em branco para usar o estável`);
	}
	return {
		ok: true,
		physics: "fem",
		solver: `CalculiX ${t.calculix.version ?? ""}`.trim(),
		summary,
		warnings,
		fem,
		view: femView(fem),
		metrics: fem.metrics,
		cells: deck.elements,
		log: tail(join(dir, "log.ccx")),
		files: nativeFile(dir, "job.frd", "resultados.frd", "text/plain")
	};
}
// src/sim/zz.ts
/** Motivo para o caso ficar fora do estimador, ou null se é elegível. */
function zzIneligible(c) {
	if (c.solver !== "calculix") return "o refinamento adaptativo só está disponível com o CalculiX";
	if (c.analysis !== "static") return "o refinamento adaptativo só está disponível na estática";
	if (c.nonlinear?.plasticity || c.nonlinear?.creep) return "o estimador ZZ supõe material elástico linear (sem plasticidade nem fluência)";
	if (c.shell || c.solidLaminate) return "o estimador ZZ só cobre sólidos isotrópicos (sem cascas nem laminados)";
	if (c.loads.some((l) => l.kind === "temperature" || l.kind === "thermalField")) return "o estimador ZZ não inclui a deformação térmica";
	if ((c.bodies?.length ? c.bodies.map((b) => b.material) : [c.material]).some((m) => m.models)) return "o estimador ZZ só cobre materiais elásticos isotrópicos (sem leis avançadas)";
	if (c.mesh.element === "hex" && c.mesh.hexMethod !== "subdivision") return "os hexaedros estruturados têm o n.º de elementos fixo nas arestas; use tetraedros ou a subdivisão";
	if (c.mesh.element === "hex" && c.mesh.order === 1 && c.mesh.integration !== "full") return "hexaedros lineares só com integração completa (C3D8): os modos incompatíveis e a integração reduzida não dão σ = D·B·u";
	return null;
}
const TET_EDGES = [
	[0, 1],
	[1, 2],
	[0, 2],
	[0, 3],
	[2, 3],
	[1, 3]
];
const dL = [
	[
		-1,
		-1,
		-1
	],
	[
		1,
		0,
		0
	],
	[
		0,
		1,
		0
	],
	[
		0,
		0,
		1
	]
];
const bary = ([r, s, t]) => [
	1 - r - s - t,
	r,
	s,
	t
];
const tet4 = (p) => ({
	N: bary(p),
	dN: dL.map((d) => [...d])
});
const tet10 = (p) => {
	const L = bary(p);
	const N = L.map((l) => l * (2 * l - 1));
	const dN = L.map((l, i) => dL[i].map((d) => (4 * l - 1) * d));
	for (const [a, b] of TET_EDGES) {
		N.push(4 * L[a] * L[b]);
		dN.push([
			0,
			1,
			2
		].map((k) => 4 * (dL[a][k] * L[b] + L[a] * dL[b][k])));
	}
	return {
		N,
		dN
	};
};
const HEX_CORNERS = [
	[
		-1,
		-1,
		-1
	],
	[
		1,
		-1,
		-1
	],
	[
		1,
		1,
		-1
	],
	[
		-1,
		1,
		-1
	],
	[
		-1,
		-1,
		1
	],
	[
		1,
		-1,
		1
	],
	[
		1,
		1,
		1
	],
	[
		-1,
		1,
		1
	]
];
const HEX_EDGES = [
	[0, 1],
	[0, 3],
	[0, 4],
	[1, 2],
	[1, 5],
	[2, 3],
	[2, 6],
	[3, 7],
	[4, 5],
	[4, 7],
	[5, 6],
	[6, 7]
];
const HEX20_NODES = [...HEX_CORNERS, ...HEX_EDGES.map(([a, b]) => HEX_CORNERS[a].map((x, k) => (x + HEX_CORNERS[b][k]) / 2))];
const hex8 = ([x, y, z]) => {
	const N = [], dN = [];
	for (const [xi, yi, zi] of HEX_CORNERS) {
		const a = 1 + x * xi, b = 1 + y * yi, c = 1 + z * zi;
		N.push(a * b * c / 8);
		dN.push([
			xi * b * c / 8,
			a * yi * c / 8,
			a * b * zi / 8
		]);
	}
	return {
		N,
		dN
	};
};
const hex20 = ([x, y, z]) => {
	const N = [], dN = [];
	for (const [xi, yi, zi] of HEX20_NODES) {
		const a = 1 + x * xi, b = 1 + y * yi, c = 1 + z * zi;
		if (xi && yi && zi) {
			const s = x * xi + y * yi + z * zi - 2;
			N.push(a * b * c * s / 8);
			dN.push([
				xi * b * c * (s + a) / 8,
				a * yi * c * (s + b) / 8,
				a * b * zi * (s + c) / 8
			]);
		} else if (!xi) {
			N.push((1 - x * x) * b * c / 4);
			dN.push([
				-x * b * c / 2,
				(1 - x * x) * yi * c / 4,
				(1 - x * x) * b * zi / 4
			]);
		} else if (!yi) {
			N.push((1 - y * y) * a * c / 4);
			dN.push([
				(1 - y * y) * xi * c / 4,
				-y * a * c / 2,
				(1 - y * y) * a * zi / 4
			]);
		} else {
			N.push((1 - z * z) * a * b / 4);
			dN.push([
				(1 - z * z) * xi * b / 4,
				(1 - z * z) * a * yi / 4,
				-z * a * b / 2
			]);
		}
	}
	return {
		N,
		dN
	};
};
const TA = .5854101966249685;
const TB = .1381966011250105;
const TET_GAUSS = [
	[
		TB,
		TB,
		TB
	],
	[
		TA,
		TB,
		TB
	],
	[
		TB,
		TA,
		TB
	],
	[
		TB,
		TB,
		TA
	]
].map((p) => ({
	p,
	w: 1 / 24
}));
const gaussHex = (pts, ws) => pts.flatMap((x, i) => pts.flatMap((y, j) => pts.map((z, k) => ({
	p: [
		x,
		y,
		z
	],
	w: ws[i] * ws[j] * ws[k]
}))));
const G2 = 1 / Math.sqrt(3);
const G3 = Math.sqrt(.6);
const HEX2 = gaussHex([-G2, G2], [1, 1]);
const HEX3 = gaussHex([
	-G3,
	0,
	G3
], [
	5 / 9,
	8 / 9,
	5 / 9
]);
const ZZ_ELEMENTS = {
	4: {
		shape: tet4,
		gauss: TET_GAUSS,
		order: 1,
		tet: true
	},
	11: {
		shape: tet10,
		gauss: TET_GAUSS,
		order: 2,
		tet: true
	},
	5: {
		shape: hex8,
		gauss: HEX2,
		order: 1,
		tet: false
	},
	17: {
		shape: hex20,
		gauss: HEX3,
		order: 2,
		tet: false
	}
};
/** σᵀD⁻¹σ (isotrópico), σ = [xx, yy, zz, xy, yz, zx]. */
function energyDensity(s, E, nu) {
	const G = E / (2 * (1 + nu));
	return (s[0] ** 2 + s[1] ** 2 + s[2] ** 2 - 2 * nu * (s[0] * s[1] + s[1] * s[2] + s[2] * s[0])) / E + (s[3] ** 2 + s[4] ** 2 + s[5] ** 2) / G;
}
function inv3(J) {
	const [[a, b, c], [d, e, f], [g, h, i]] = J;
	const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
	const det = a * A + b * B + c * C;
	return {
		inv: [
			[
				A,
				-(b * i - c * h),
				b * f - c * e
			],
			[
				B,
				a * i - c * g,
				-(a * f - c * d)
			],
			[
				C,
				-(a * h - b * g),
				a * e - b * d
			]
		].map((r) => r.map((v) => v / det)),
		det
	};
}
const COMPS = [
	"SXX",
	"SYY",
	"SZZ",
	"SXY",
	"SYZ",
	"SZX"
];
/**
* Estimativa ZZ e novos tamanhos para atingir `target` (erro relativo, p.ex. 0.05): erro admissível
* por elemento ē = η̄·√(‖u‖²+‖e‖²)/√m, ξ = ‖e‖ᵢ/ē, h' = h·ξ^(−1/p). h'/h fica em [0,2; 2] (escolha
* nossa, para o refinamento não saltar demasiado de uma vez) e h' em [tamanho mínimo, tamanho global].
*/
function zzEstimate(c, m, blocks, target) {
	const last = (name) => [...blocks].reverse().find((b) => b.name === name);
	const disp = last("DISP"), stress = last("STRESS");
	if (!disp || !stress) throw new Error("O resultado não tem deslocamentos e tensões nodais (DISP/STRESS)");
	const si = COMPS.map((n) => stress.components.indexOf(n));
	if (si.some((i) => i < 0)) throw new Error(`Componentes de tensão em falta no resultado: ${stress.components.join(", ")}`);
	const di = [
		"D1",
		"D2",
		"D3"
	].map((n) => disp.components.indexOf(n));
	const du = di.some((i) => i < 0) ? [
		0,
		1,
		2
	] : di;
	const groups = c.bodies?.length ? c.bodies.map((b) => ({
		blocks: solidBlocks(m, [b]),
		mat: b.material
	})) : [{
		blocks: solidBlocks(m),
		mat: c.material
	}];
	const elements = [];
	let energy2 = 0, err2 = 0;
	for (const { blocks: bl, mat } of groups) {
		const { E, nu } = mat;
		const lam = E * nu / ((1 + nu) * (1 - 2 * nu)), G = E / (2 * (1 + nu));
		for (const { type, nodes } of elementsOf(bl)) {
			const el = ZZ_ELEMENTS[type];
			if (!el) throw new Error(`Elemento Gmsh ${type} sem funções de forma para o estimador`);
			const X = nodes.map((n) => m.nodes.get(n));
			const U = nodes.map((n) => {
				const d = disp.data.get(n);
				if (!d) throw new Error(`Nó ${n} sem deslocamento no resultado`);
				return du.map((k) => d[k]);
			});
			const S = nodes.map((n) => {
				const d = stress.data.get(n);
				if (!d) throw new Error(`Nó ${n} sem tensão no resultado`);
				return si.map((k) => d[k]);
			});
			let vol = 0, e2 = 0, u2 = 0;
			for (const { p, w } of el.gauss) {
				const { N, dN } = el.shape(p);
				const { inv, det } = inv3([
					0,
					1,
					2
				].map((i) => [
					0,
					1,
					2
				].map((j) => dN.reduce((acc, d, k) => acc + d[i] * X[k][j], 0))));
				if (!(det > 0)) throw new Error("Elemento com jacobiano não positivo no estimador de erro");
				const g = [
					[
						0,
						0,
						0
					],
					[
						0,
						0,
						0
					],
					[
						0,
						0,
						0
					]
				];
				dN.forEach((d, k) => {
					const dx = [
						0,
						1,
						2
					].map((b) => inv[b][0] * d[0] + inv[b][1] * d[1] + inv[b][2] * d[2]);
					for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) g[a][b] += U[k][a] * dx[b];
				});
				const tr = g[0][0] + g[1][1] + g[2][2];
				const sh = [
					lam * tr + 2 * G * g[0][0],
					lam * tr + 2 * G * g[1][1],
					lam * tr + 2 * G * g[2][2],
					G * (g[0][1] + g[1][0]),
					G * (g[1][2] + g[2][1]),
					G * (g[2][0] + g[0][2])
				];
				const ss = [
					0,
					1,
					2,
					3,
					4,
					5
				].map((q) => N.reduce((acc, n, k) => acc + n * S[k][q], 0));
				const dv = w * det;
				vol += dv;
				u2 += energyDensity(sh, E, nu) * dv;
				e2 += energyDensity(ss.map((v, q) => v - sh[q]), E, nu) * dv;
			}
			const h = el.tet ? Math.cbrt(6 * Math.SQRT2 * vol) : Math.cbrt(vol);
			elements.push({
				corners: nodes.slice(0, SOLIDS[type].corners),
				type,
				volume: vol,
				h,
				err2: e2,
				energy2: u2,
				hNew: h
			});
			energy2 += u2;
			err2 += e2;
		}
	}
	const total = energy2 + err2;
	const eta = total > 0 ? Math.sqrt(err2 / total) : 0;
	const ebar = target * Math.sqrt(total) / Math.sqrt(Math.max(1, elements.length));
	const hMin = minSizeFloor(c), hMax = c.mesh.size;
	for (const e of elements) {
		const p = ZZ_ELEMENTS[e.type].order;
		const xi = ebar > 0 ? Math.sqrt(e.err2) / ebar : 0;
		const ratio = xi > 0 ? Math.min(2, Math.max(.2, xi ** (-1 / p))) : 2;
		e.hNew = Math.min(hMax, Math.max(hMin, e.h * ratio));
	}
	return {
		eta,
		energy2,
		err2,
		elements
	};
}
/**
* Malha de fundo (vista de pós-processamento do Gmsh) com o tamanho novo em cada nó de canto
* (o menor dos elementos vizinhos). Usada com `Background Mesh View[0]`.
*/
function bgmPos(m, elements) {
	const size = /* @__PURE__ */ new Map();
	for (const e of elements) for (const n of e.corners) size.set(n, Math.min(size.get(n) ?? Infinity, e.hNew));
	const f = (v) => Number(v.toPrecision(9)).toString();
	const out = ["View \"bgm\" {"];
	for (const e of elements) {
		const xs = e.corners.flatMap((n) => m.nodes.get(n)).map(f).join(",");
		const vs = e.corners.map((n) => f(size.get(n))).join(",");
		out.push(`${e.corners.length === 4 ? "SS" : "SH"}(${xs}){${vs}};`);
	}
	out.push("};");
	return out.join("\n") + "\n";
}
// src/sim/openfoam.ts
const head = (cls, object, location) => `/*--------------------------------*- C++ -*----------------------------------*\\
  Gerado pelo CAD prototipo (ficheiros ASCII puros, como o OpenFOAM espera)
\\*---------------------------------------------------------------------------*/
FoamFile
{
    version     2.0;
    format      ascii;
    class       ${cls};${location ? `\n    location    "${location}";` : ""}
    object      ${object};
}
`;
const vec = (v) => `(${v.map((x) => +x.toPrecision(10)).join(" ")})`;
const m = (v) => v.map((x) => x * .001);
/** Valores de entrada da turbulência (intensidade 5 %, escala 0,07 · comprimento característico). */
function turbulenceInlet(U, refLengthMm) {
	const I = .05, Cmu = .09;
	const l = .07 * refLengthMm * .001;
	const k = 1.5 * (U * I) ** 2;
	return {
		k,
		omega: Math.sqrt(k) / (Cmu ** .25 * l),
		epsilon: Cmu ** .75 * k ** 1.5 / l
	};
}
function openfoamCase(c, stl) {
	assertCfdCase(c);
	const f = {};
	const internal = c.regime === "internal";
	const turb = turbulenceInlet(Math.hypot(...c.velocity), c.refLength);
	const rans = c.turbulence !== "laminar";
	const walls = internal ? ["walls"] : ["body"];
	const surfaces = Object.keys(c.groups);
	for (const [name, text] of Object.entries(stl)) f[`constant/triSurface/${name}.stl`] = text;
	const s = c.mesh.size;
	let min, max;
	if (internal) {
		min = c.bbox.min.map((x) => x - 2 * s);
		max = c.bbox.max.map((x) => x + 2 * s);
	} else ({min, max} = c.domain);
	const n = min.map((x, k) => Math.max(1, Math.ceil((max[k] - x) / s)));
	const v = [
		[
			0,
			0,
			0
		],
		[
			1,
			0,
			0
		],
		[
			1,
			1,
			0
		],
		[
			0,
			1,
			0
		],
		[
			0,
			0,
			1
		],
		[
			1,
			0,
			1
		],
		[
			1,
			1,
			1
		],
		[
			0,
			1,
			1
		]
	].map((b) => b.map((t, k) => t ? max[k] : min[k]));
	const faces = [
		[
			0,
			4,
			7,
			3
		],
		[
			1,
			2,
			6,
			5
		],
		[
			0,
			1,
			5,
			4
		],
		[
			3,
			7,
			6,
			2
		],
		[
			0,
			3,
			2,
			1
		],
		[
			4,
			5,
			6,
			7
		]
	];
	const ax = [
		0,
		1,
		2
	].reduce((a, k) => Math.abs(c.velocity[k]) > Math.abs(c.velocity[a]) ? k : a, 0);
	const up = 2 * ax + (c.velocity[ax] >= 0 ? 0 : 1), down = 2 * ax + (c.velocity[ax] >= 0 ? 1 : 0);
	const patch = (name, type, idx) => `    ${name}\n    {\n        type ${type};\n        faces\n        (\n${idx.map((i) => `            (${faces[i].join(" ")})`).join("\n")}\n        );\n    }`;
	const boundary = internal ? [patch("background", "patch", [
		0,
		1,
		2,
		3,
		4,
		5
	])] : [
		patch("inlet", "patch", [up]),
		patch("outlet", "patch", [down]),
		patch("sides", "patch", [
			0,
			1,
			2,
			3,
			4,
			5
		].filter((i) => i !== up && i !== down))
	];
	f["system/blockMeshDict"] = `${head("dictionary", "blockMeshDict")}
scale   0.001;

vertices
(
${v.map((p) => `    ${vec(p)}`).join("\n")}
);

blocks
(
    hex (0 1 2 3 4 5 6 7) (${n.join(" ")}) simpleGrading (1 1 1)
);

boundary
(
${boundary.join("\n")}
);
`;
	const [l0, l1] = c.mesh.surfaceLevel;
	f["system/surfaceFeatureExtractDict"] = `${head("dictionary", "surfaceFeatureExtractDict")}
${surfaces.map((name) => `${name}.stl
{
    extractionMethod    extractFromSurface;
    extractFromSurfaceCoeffs
    {
        includedAngle   150;
    }
    writeObj            no;
}`).join("\n\n")}
`;
	f["system/snappyHexMeshDict"] = `${head("dictionary", "snappyHexMeshDict")}
castellatedMesh true;
snap            true;
addLayers       ${c.mesh.layers > 0 ? "true" : "false"};

geometry
{
${surfaces.map((name) => `    ${name}.stl\n    {\n        type triSurfaceMesh;\n        name ${name};\n    }`).join("\n")}
}

castellatedMeshControls
{
    maxLocalCells       2000000;
    maxGlobalCells      4000000;
    minRefinementCells  0;
    maxLoadUnbalance    0.10;
    nCellsBetweenLevels 3;
    features
    (
${surfaces.map((name) => `        { file "${name}.eMesh"; level ${l1}; }`).join("\n")}
    );
    refinementSurfaces
    {
${surfaces.map((name) => `        ${name}\n        {\n            level (${l0} ${l1});\n            patchInfo { type ${walls.includes(name) ? "wall" : "patch"}; }\n        }`).join("\n")}
    }
    resolveFeatureAngle 30;
    refinementRegions {}
    locationInMesh ${vec(m(c.insidePoint))};
    allowFreeStandingZoneFaces true;
}

snapControls
{
    nSmoothPatch    3;
    tolerance       2.0;
    nSolveIter      50;
    nRelaxIter      5;
    nFeatureSnapIter 10;
    implicitFeatureSnap false;
    explicitFeatureSnap true;
    multiRegionFeatureSnap false;
}

addLayersControls
{
    relativeSizes   true;
    layers
    {
${walls.map((w) => `        ${w} { nSurfaceLayers ${c.mesh.layers}; }`).join("\n")}
    }
    expansionRatio  1.2;
    finalLayerThickness 0.5;
    minThickness    0.1;
    nGrow           0;
    featureAngle    60;
    slipFeatureAngle 30;
    nRelaxIter      3;
    nSmoothSurfaceNormals 1;
    nSmoothNormals  3;
    nSmoothThickness 10;
    maxFaceThicknessRatio 0.5;
    maxThicknessToMedialRatio 0.3;
    minMedialAxisAngle 90;
    nBufferCellsNoExtrude 0;
    nLayerIter      50;
}

meshQualityControls
{
    maxNonOrtho     65;
    maxBoundarySkewness 20;
    maxInternalSkewness 4;
    maxConcave      80;
    minVol          1e-15;
    minTetQuality   1e-15;
    minArea         -1;
    minTwist        0.02;
    minDeterminant  0.001;
    minFaceWeight   0.05;
    minVolRatio     0.01;
    minTriangleTwist -1;
    nSmoothScale    4;
    errorReduction  0.75;
    relaxed
    {
        maxNonOrtho 75;
    }
}

mergeTolerance 1e-6;
`;
	f["constant/transportProperties"] = `${head("dictionary", "transportProperties", "constant")}
transportModel  Newtonian;

nu              [0 2 -1 0 0 0 0] ${c.fluid.nu};

// rho = ${c.fluid.rho} kg/m3 (o simpleFoam usa a pressao cinematica p/rho)
`;
	f["constant/turbulenceProperties"] = `${head("dictionary", "turbulenceProperties", "constant")}
simulationType  ${rans ? "RAS" : "laminar"};
${rans ? `
RAS
{
    RASModel        ${c.turbulence};
    turbulence      on;
    printCoeffs     on;
}
` : ""}`;
	const field = (name, cls, dims, internalValue, bcs) => `${head(cls, name, "0")}
dimensions      ${dims};

internalField   uniform ${internalValue};

boundaryField
{
${Object.entries(bcs).map(([p, b]) => `    ${p}\n    {\n        ${b}\n    }`).join("\n")}
}
`;
	const Uin = vec(c.velocity);
	const zero = internal ? "(0 0 0)" : Uin;
	const pat = internal ? {
		inlet: "",
		outlet: "",
		walls: "",
		background: ""
	} : {
		inlet: "",
		outlet: "",
		sides: "",
		body: ""
	};
	const bcs = (fn) => Object.fromEntries(Object.keys(pat).map((p) => [p, fn(p)]));
	const isWall = (p) => p === "walls" || p === "body";
	f["0/U"] = field("U", "volVectorField", "[0 1 -1 0 0 0 0]", zero, bcs((p) => p === "inlet" ? `type fixedValue;\n        value uniform ${Uin};` : isWall(p) ? "type noSlip;" : p === "sides" ? "type slip;" : p === "outlet" ? `type inletOutlet;\n        inletValue uniform (0 0 0);\n        value uniform ${zero};` : "type zeroGradient;"));
	f["0/p"] = field("p", "volScalarField", "[0 2 -2 0 0 0 0]", "0", bcs((p) => p === "outlet" ? "type fixedValue;\n        value uniform 0;" : p === "sides" ? "type slip;" : "type zeroGradient;"));
	if (rans) {
		const scalar = (name, val, wall) => field(name, "volScalarField", name === "k" ? "[0 2 -2 0 0 0 0]" : name === "omega" ? "[0 0 -1 0 0 0 0]" : "[0 2 -3 0 0 0 0]", String(val), bcs((p) => p === "inlet" ? `type fixedValue;\n        value uniform ${val};` : isWall(p) ? `type ${wall};\n        value uniform ${val};` : p === "sides" ? "type slip;" : p === "outlet" ? `type inletOutlet;\n        inletValue uniform ${val};\n        value uniform ${val};` : "type zeroGradient;"));
		f["0/k"] = scalar("k", turb.k, "kqRWallFunction");
		if (c.turbulence === "kOmegaSST") f["0/omega"] = scalar("omega", turb.omega, "omegaWallFunction");
		else f["0/epsilon"] = scalar("epsilon", turb.epsilon, "epsilonWallFunction");
		f["0/nut"] = field("nut", "volScalarField", "[0 2 -1 0 0 0 0]", "0", bcs((p) => isWall(p) ? "type nutkWallFunction;\n        value uniform 0;" : p === "sides" ? "type slip;" : "type calculated;\n        value uniform 0;"));
	}
	const funcs = [...["inlet", "outlet"].map((p) => `    flux_${p}\n    {\n        type            surfaceFieldValue;\n        libs            ("libfieldFunctionObjects.so");\n        writeControl    timeStep;\n        writeInterval   1;\n        log             true;\n        writeFields     false;\n        regionType      patch;\n        name            ${p};\n        operation       sum;\n        fields          (phi);\n    }\n    pAvg_${p}\n    {\n        type            surfaceFieldValue;\n        libs            ("libfieldFunctionObjects.so");\n        writeControl    timeStep;\n        writeInterval   1;\n        log             false;\n        writeFields     false;\n        regionType      patch;\n        name            ${p};\n        operation       areaAverage;\n        fields          (p);\n    }`), ...internal ? [] : [`    forces_body\n    {\n        type            forces;\n        libs            ("libforces.so");\n        writeControl    timeStep;\n        writeInterval   1;\n        log             false;\n        patches         (body);\n        rho             rhoInf;\n        rhoInf          ${c.fluid.rho};\n        CofR            (0 0 0);\n    }`]];
	f["system/controlDict"] = `${head("dictionary", "controlDict")}
application     simpleFoam;
startFrom       latestTime;
startTime       0;
stopAt          endTime;
endTime         ${c.iterations};
deltaT          1;
writeControl    timeStep;
writeInterval   ${c.iterations};
purgeWrite      1;
writeFormat     ascii;
writePrecision  8;
writeCompression off;
timeFormat      general;
timePrecision   6;
runTimeModifiable true;

functions
{
${funcs.join("\n")}
}
`;
	f["system/fvSchemes"] = `${head("dictionary", "fvSchemes")}
ddtSchemes      { default steadyState; }
gradSchemes     { default Gauss linear; grad(U) cellLimited Gauss linear 1; }
divSchemes
{
    default         none;
    div(phi,U)      bounded Gauss linearUpwind grad(U);
    div(phi,k)      bounded Gauss upwind;
    div(phi,omega)  bounded Gauss upwind;
    div(phi,epsilon) bounded Gauss upwind;
    div((nuEff*dev2(T(grad(U))))) Gauss linear;
}
laplacianSchemes { default Gauss linear limited corrected 0.33; }
interpolationSchemes { default linear; }
snGradSchemes   { default limited corrected 0.33; }
wallDist        { method meshWave; }
`;
	f["system/fvSolution"] = `${head("dictionary", "fvSolution")}
solvers
{
    p
    {
        solver          GAMG;
        smoother        GaussSeidel;
        tolerance       1e-7;
        relTol          0.05;
    }
    "(U|k|omega|epsilon)"
    {
        solver          smoothSolver;
        smoother        symGaussSeidel;
        tolerance       1e-8;
        relTol          0.1;
    }
}

SIMPLE
{
    nNonOrthogonalCorrectors 1;
    consistent      yes;
    residualControl
    {
        p               1e-4;
        U               1e-5;
        "(k|omega|epsilon)" 1e-5;
    }
}

relaxationFactors
{
    equations
    {
        U               0.9;
        ".*"            0.8;
    }
}
`;
	f["Allrun"] = `#!/bin/sh
# Gerado pelo CAD prototipo: malha (blockMesh + snappyHexMesh) e simpleFoam.
cd "\${0%/*}" || exit 1
set -e
blockMesh > log.blockMesh 2>&1
surfaceFeatureExtract > log.surfaceFeatureExtract 2>&1
snappyHexMesh -overwrite > log.snappyHexMesh 2>&1
checkMesh > log.checkMesh 2>&1 || true
simpleFoam > log.simpleFoam 2>&1
`;
	return f;
}
// src/sim/foamread.ts
/** Conteúdo entre o primeiro "(" depois do cabeçalho de lista "N (" e o ")" correspondente. */
function listBody(text, from = 0) {
	const re = /(\d+)\s*\(/g;
	re.lastIndex = from;
	const m = re.exec(text);
	if (!m) return null;
	let depth = 1, i = m.index + m[0].length;
	const start = i;
	for (; i < text.length && depth > 0; i++) if (text[i] === "(") depth++;
	else if (text[i] === ")") depth--;
	return {
		n: Number(m[1]),
		body: text.slice(start, i - 1),
		end: i
	};
}
const stripHeader = (t) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "").replace(/FoamFile\s*\{[\s\S]*?\}/, "");
/** Números de uma lista, separados por espaços; lista vazia ("0()") → [] (não [0]). */
const numbers = (body) => body.trim() ? body.trim().split(/\s+/).map(Number) : [];
function readLabels(text) {
	const l = listBody(stripHeader(text));
	return l ? numbers(l.body) : [];
}
function readPoints(text) {
	const l = listBody(stripHeader(text));
	if (!l) return [];
	return [...l.body.matchAll(/\(([^()]+)\)/g)].map((m) => m[1].trim().split(/\s+/).map(Number));
}
function readFaces(text) {
	const l = listBody(stripHeader(text));
	if (!l) return [];
	return [...l.body.matchAll(/\d+\s*\(([^()]+)\)/g)].map((m) => m[1].trim().split(/\s+/).map(Number));
}
/** Patches do ficheiro `boundary`: nome → { startFace, nFaces }. */
function readBoundary(text) {
	const out = /* @__PURE__ */ new Map();
	const t = stripHeader(text);
	for (const m of t.matchAll(/(\w+)\s*\{([^{}]*)\}/g)) {
		const n = /nFaces\s+(\d+)/.exec(m[2]), s = /startFace\s+(\d+)/.exec(m[2]);
		if (n && s) out.set(m[1], {
			start: Number(s[1]),
			n: Number(n[1])
		});
	}
	return out;
}
/** Campo escalar: valores internos e, por patch, os valores escritos (ou null se o patch não os escreve). */
function readScalarField(text) {
	const t = stripHeader(text);
	const parse = (s) => {
		const u = /^\s*uniform\s+([-+\deE.]+)/.exec(s);
		if (u) return Number(u[1]);
		const nu = /nonuniform\s+List<scalar>\s*/.exec(s);
		if (nu) {
			const l = listBody(s, nu.index);
			return l ? numbers(l.body) : null;
		}
		return null;
	};
	const im = /internalField\s+([\s\S]*?;)/.exec(t);
	const internal = im ? parse(t.slice(im.index + 13)) ?? 0 : 0;
	const patches = /* @__PURE__ */ new Map();
	const bf = t.indexOf("boundaryField");
	if (bf >= 0) {
		const body = t.slice(bf);
		for (const m of body.matchAll(/(\w+)\s*\{/g)) {
			if (m[1] === "boundaryField") continue;
			let depth = 1, i = m.index + m[0].length;
			const start = i;
			for (; i < body.length && depth > 0; i++) if (body[i] === "{") depth++;
			else if (body[i] === "}") depth--;
			const blk = body.slice(start, i - 1);
			const v = /\bvalue\s+([\s\S]*?;)/.exec(blk);
			patches.set(m[1], v ? parse(blk.slice(v.index + 5)) : null);
		}
	}
	return {
		internal,
		patches
	};
}
const area = (pts, f) => {
	let ax = 0, ay = 0, az = 0;
	const p0 = pts[f[0]];
	for (let k = 1; k + 1 < f.length; k++) {
		const a = pts[f[k]], b = pts[f[k + 1]];
		const u = [
			a[0] - p0[0],
			a[1] - p0[1],
			a[2] - p0[2]
		], v = [
			b[0] - p0[0],
			b[1] - p0[1],
			b[2] - p0[2]
		];
		ax += u[1] * v[2] - u[2] * v[1];
		ay += u[2] * v[0] - u[0] * v[2];
		az += u[0] * v[1] - u[1] * v[0];
	}
	return .5 * Math.hypot(ax, ay, az);
};
/** Soma de phi num patch (m³/s; negativa a entrar). */
function patchFlux(phi, mesh, patch) {
	const v = phi.patches.get(patch);
	const b = mesh.boundary.get(patch);
	if (v === void 0 || v === null || !b) return NaN;
	return typeof v === "number" ? v * b.n : v.reduce((s, x) => s + x, 0);
}
/** Média por área de um campo escalar num patch (valor escrito ou, se não houver, o da célula vizinha). */
function patchAverage(field, mesh, patch) {
	const b = mesh.boundary.get(patch);
	if (!b) return NaN;
	const pv = field.patches.get(patch);
	let sa = 0, s = 0;
	for (let k = 0; k < b.n; k++) {
		const fi = b.start + k;
		const a = area(mesh.points, mesh.faces[fi]);
		const v = pv !== null && pv !== void 0 ? typeof pv === "number" ? pv : pv[k] : typeof field.internal === "number" ? field.internal : field.internal[mesh.owner[fi]];
		sa += a;
		s += a * v;
	}
	return s / sa;
}
/**
* Força de pressão (cinemática × ρ = N) que o fluido exerce num patch: Σ p·S, com S a apontar para
* fora do domínio de fluido (para dentro do corpo). Não inclui a parcela viscosa.
*/
function patchPressureForce(p, mesh, patch, rho) {
	const b = mesh.boundary.get(patch);
	if (!b) return [
		NaN,
		NaN,
		NaN
	];
	const pv = p.patches.get(patch);
	const F = [
		0,
		0,
		0
	];
	for (let k = 0; k < b.n; k++) {
		const fi = b.start + k;
		const f = mesh.faces[fi], pts = mesh.points;
		const S = [
			0,
			0,
			0
		];
		const p0 = pts[f[0]];
		for (let q = 1; q + 1 < f.length; q++) {
			const a = pts[f[q]], c = pts[f[q + 1]];
			const u = [
				a[0] - p0[0],
				a[1] - p0[1],
				a[2] - p0[2]
			], v = [
				c[0] - p0[0],
				c[1] - p0[1],
				c[2] - p0[2]
			];
			S[0] += .5 * (u[1] * v[2] - u[2] * v[1]);
			S[1] += .5 * (u[2] * v[0] - u[0] * v[2]);
			S[2] += .5 * (u[0] * v[1] - u[1] * v[0]);
		}
		const val = pv !== null && pv !== void 0 ? typeof pv === "number" ? pv : pv[k] : typeof p.internal === "number" ? p.internal : p.internal[mesh.owner[fi]];
		for (let q = 0; q < 3; q++) F[q] += rho * val * S[q];
	}
	return F;
}
// src/sim/su2.ts
function su2Config(c) {
	assertCfdCase(c);
	const U = Math.hypot(...c.velocity);
	const dir = c.velocity.map((x) => x / U);
	const rans = c.turbulence !== "laminar";
	const internal = c.regime === "internal";
	const wall = internal ? "walls" : "body";
	const mu = c.fluid.rho * c.fluid.nu;
	return [
		`% Gerado pelo CAD protótipo — ${safeText(c.title)}`,
		...c.hypotheses.map((h) => `% ${safeText(h, Infinity)}`),
		`SOLVER= ${rans ? "INC_RANS" : "INC_NAVIER_STOKES"}`,
		...rans ? [`KIND_TURB_MODEL= ${c.turbulence === "kOmegaSST" ? "SST" : "SA"}`] : [],
		"MATH_PROBLEM= DIRECT",
		"RESTART_SOL= NO",
		"INC_NONDIM= DIMENSIONAL",
		"INC_DENSITY_MODEL= CONSTANT",
		`INC_DENSITY_INIT= ${c.fluid.rho}`,
		`INC_VELOCITY_INIT= ( ${(internal ? [
			0,
			0,
			0
		] : c.velocity).join(", ")} )`,
		"INC_ENERGY_EQUATION= NO",
		"VISCOSITY_MODEL= CONSTANT_VISCOSITY",
		`MU_CONSTANT= ${mu.toExponential(6)}`,
		...rans ? ["FREESTREAM_TURBULENCEINTENSITY= 0.05", "FREESTREAM_TURB2LAMVISCRATIO= 10.0"] : [],
		`MARKER_HEATFLUX= ( ${wall}, 0.0 )`,
		...internal ? [
			"INC_INLET_TYPE= VELOCITY_INLET",
			`MARKER_INLET= ( inlet, 293.15, ${U}, ${dir.join(", ")} )`,
			"INC_OUTLET_TYPE= PRESSURE_OUTLET",
			"MARKER_OUTLET= ( outlet, 0.0 )",
			"MARKER_ANALYZE= ( inlet, outlet )",
			"MARKER_ANALYZE_AVERAGE= AREA"
		] : ["MARKER_FAR= ( farfield )", "MARKER_MONITORING= ( body )"],
		`MARKER_PLOTTING= ( ${wall} )`,
		"NUM_METHOD_GRAD= WEIGHTED_LEAST_SQUARES",
		"CFL_NUMBER= 20.0",
		"CFL_ADAPT= YES",
		"CONV_NUM_METHOD_FLOW= FDS",
		"MUSCL_FLOW= YES",
		"SLOPE_LIMITER_FLOW= NONE",
		...rans ? ["CONV_NUM_METHOD_TURB= SCALAR_UPWIND", "MUSCL_TURB= NO"] : [],
		"LINEAR_SOLVER= FGMRES",
		"LINEAR_SOLVER_PREC= ILU",
		"LINEAR_SOLVER_ERROR= 1E-6",
		"LINEAR_SOLVER_ITER= 10",
		`ITER= ${c.iterations}`,
		"CONV_FIELD= RMS_PRESSURE",
		"CONV_RESIDUAL_MINVAL= -8",
		"MESH_FILENAME= mesh.su2",
		"MESH_FORMAT= SU2",
		"OUTPUT_FILES= ( RESTART, PARAVIEW, SURFACE_PARAVIEW )",
		"SCREEN_OUTPUT= ( INNER_ITER, RMS_PRESSURE, RMS_VELOCITY-X, RMS_VELOCITY-Y, RMS_VELOCITY-Z )",
		`HISTORY_OUTPUT= ( ITER, RMS_RES, ${internal ? "FLOW_COEFF" : "AERO_COEFF"} )`,
		""
	].join("\n");
}
// src/sim/foamfields.ts
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "").replace(/FoamFile\s*\{[\s\S]*?\}/, "");
/**
* Lê "uniform x", "uniform (x y z)" ou "nonuniform List<scalar|vector> N (…)" a partir do início de
* `s`: uniforme → componentes; não uniforme → componentes de cada elemento.
*/
function parseValue(s) {
	const u = /^\s*uniform\s+(\([^()]*\)|[-+\deE.]+)/.exec(s);
	if (u) return u[1].startsWith("(") ? u[1].slice(1, -1).trim().split(/\s+/).map(Number) : [Number(u[1])];
	const nu = /^\s*nonuniform\s+List<(scalar|vector)>\s*(\d+)\s*\(/.exec(s);
	if (!nu) return null;
	let depth = 1, i = nu.index + nu[0].length;
	const start = i;
	for (; i < s.length && depth > 0; i++) if (s[i] === "(") depth++;
	else if (s[i] === ")") depth--;
	const body = s.slice(start, i - 1);
	if (nu[1] === "scalar") return body.trim() ? body.trim().split(/\s+/).map((x) => [Number(x)]) : [];
	return [...body.matchAll(/\(([^()]+)\)/g)].map((m) => m[1].trim().split(/\s+/).map(Number));
}
function readField(text) {
	const t = strip(text);
	const im = /internalField\s+/.exec(t);
	const internal = (im ? parseValue(t.slice(im.index + im[0].length)) : null) ?? [0];
	const patches = /* @__PURE__ */ new Map();
	const bf = t.indexOf("boundaryField");
	if (bf >= 0) {
		const body = t.slice(bf + 13);
		let i = body.indexOf("{") + 1;
		while (i < body.length) {
			const m = /\s*(\w+)\s*\{/y;
			m.lastIndex = i;
			const h = m.exec(body);
			if (!h) break;
			let depth = 1, j = m.lastIndex;
			const start = j;
			for (; j < body.length && depth > 0; j++) if (body[j] === "{") depth++;
			else if (body[j] === "}") depth--;
			const blk = body.slice(start, j - 1);
			const type = /\btype\s+(\w+)\s*;/.exec(blk)?.[1] ?? "";
			const v = /\bvalue\s+/.exec(blk);
			patches.set(h[1], {
				type,
				value: v ? parseValue(blk.slice(v.index + v[0].length)) : null
			});
			i = j;
		}
	}
	return {
		internal,
		patches
	};
}
/** Valor (componentes) da célula `c`. */
const cellValue = (f, c) => Array.isArray(f.internal[0]) ? f.internal[c] : f.internal;
/** Valor (componentes) da face `k` de um patch: o escrito ou, se não houver, o da célula vizinha. */
function faceValue(f, mesh, patch, k, ncomp) {
	const p = f.patches.get(patch);
	const b = mesh.boundary.get(patch);
	if (p?.type === "noSlip") return new Array(ncomp).fill(0);
	const v = p?.value;
	if (v) return Array.isArray(v[0]) ? v[k] : v;
	return cellValue(f, mesh.owner[b.start + k]);
}
/**
* Valores nos pontos da malha: média das células que os contêm; nos patches com valor imposto
* (fixedValue, noSlip, inletOutlet com valor) o ponto fica com a média das faces desse patch.
*/
function pointValues(f, mesh, ncomp) {
	const np = mesh.points.length;
	const sum = new Float64Array(np * ncomp), cnt = new Float64Array(np);
	const add = (pt, v) => {
		cnt[pt]++;
		for (let q = 0; q < ncomp; q++) sum[pt * ncomp + q] += v[q];
	};
	for (let fi = 0; fi < mesh.faces.length; fi++) {
		const o = cellValue(f, mesh.owner[fi]);
		for (const pt of mesh.faces[fi]) add(pt, o);
		if (fi < mesh.neighbour.length) {
			const nb = cellValue(f, mesh.neighbour[fi]);
			for (const pt of mesh.faces[fi]) add(pt, nb);
		}
	}
	for (let i = 0; i < np; i++) if (cnt[i]) for (let q = 0; q < ncomp; q++) sum[i * ncomp + q] /= cnt[i];
	const bsum = new Float64Array(np * ncomp), bcnt = new Float64Array(np);
	for (const [name, b] of mesh.boundary) {
		const p = f.patches.get(name);
		if (!p || !(p.type === "noSlip" || p.type === "fixedValue")) continue;
		for (let k = 0; k < b.n; k++) {
			const v = faceValue(f, mesh, name, k, ncomp);
			for (const pt of mesh.faces[b.start + k]) {
				bcnt[pt]++;
				for (let q = 0; q < ncomp; q++) bsum[pt * ncomp + q] += v[q];
			}
		}
	}
	for (let i = 0; i < np; i++) if (bcnt[i]) for (let q = 0; q < ncomp; q++) sum[i * ncomp + q] = bsum[i * ncomp + q] / bcnt[i];
	return sum;
}
/** Triângulos (em leque) e valores nodais de um patch; posições em mm. */
function patchLayer(name, mesh, patch, fields, visible) {
	const b = mesh.boundary.get(patch);
	if (!b || !b.n) return null;
	const index = /* @__PURE__ */ new Map();
	const positions = [], triangles = [];
	for (let k = 0; k < b.n; k++) {
		const loc = mesh.faces[b.start + k].map((pt) => {
			let i = index.get(pt);
			if (i === void 0) {
				i = index.size;
				index.set(pt, i);
				positions.push(...mesh.points[pt].map((x) => x * 1e3));
			}
			return i;
		});
		for (let q = 1; q + 1 < loc.length; q++) triangles.push(loc[0], loc[q], loc[q + 1]);
	}
	return {
		name,
		visible,
		positions,
		triangles,
		values: fields.map((lf) => {
			if (!lf) return null;
			const s = new Float64Array(index.size), c = new Float64Array(index.size);
			for (let k = 0; k < b.n; k++) {
				const v = lf.map(faceValue(lf.field, mesh, patch, k, lf.ncomp));
				for (const pt of mesh.faces[b.start + k]) {
					const i = index.get(pt);
					s[i] += v;
					c[i]++;
				}
			}
			return [...s].map((x, i) => x / c[i]);
		})
	};
}
/** Corte plano (ponto e normal em metros) com os campos interpolados; posições em mm. */
function sliceLayer(name, mesh, origin, normal, fields, visible) {
	const nn = Math.hypot(normal[0], normal[1], normal[2]);
	const n = normal.map((x) => x / nn);
	const pts = mesh.points;
	const tol = 1e-12;
	const d = pts.map((p) => {
		const s = (p[0] - origin[0]) * n[0] + (p[1] - origin[1]) * n[1] + (p[2] - origin[2]) * n[2];
		return Math.abs(s) < tol ? tol : s;
	});
	const a = Math.abs(n[0]) < .9 ? [
		1,
		0,
		0
	] : [
		0,
		1,
		0
	];
	const u = [
		n[1] * a[2] - n[2] * a[1],
		n[2] * a[0] - n[0] * a[2],
		n[0] * a[1] - n[1] * a[0]
	];
	const ul = Math.hypot(u[0], u[1], u[2]);
	for (let q = 0; q < 3; q++) u[q] /= ul;
	const w = [
		n[1] * u[2] - n[2] * u[1],
		n[2] * u[0] - n[0] * u[2],
		n[0] * u[1] - n[1] * u[0]
	];
	let nCells = 0;
	for (const c of mesh.owner) if (c >= nCells) nCells = c + 1;
	const cellFaces = Array.from({ length: nCells }, () => []);
	mesh.owner.forEach((c, fi) => cellFaces[c].push(fi));
	mesh.neighbour.forEach((c, fi) => cellFaces[c].push(fi));
	const pv = fields.map((lf) => lf ? pointValues(lf.field, mesh, lf.ncomp) : null);
	const edgeIndex = /* @__PURE__ */ new Map();
	const positions = [], triangles = [];
	const values = fields.map(() => []);
	const cut = (i, j) => {
		const key = i < j ? `${i},${j}` : `${j},${i}`;
		let k = edgeIndex.get(key);
		if (k !== void 0) return k;
		k = edgeIndex.size;
		edgeIndex.set(key, k);
		const t = d[i] / (d[i] - d[j]);
		const P = pts[i], Q = pts[j];
		positions.push(...[
			0,
			1,
			2
		].map((q) => (P[q] + t * (Q[q] - P[q])) * 1e3));
		fields.forEach((lf, fi) => {
			const arr = pv[fi];
			if (!lf || !arr) return;
			const vi = Array.from(arr.subarray(i * lf.ncomp, (i + 1) * lf.ncomp)), vj = Array.from(arr.subarray(j * lf.ncomp, (j + 1) * lf.ncomp));
			values[fi].push(lf.map(vi.map((x, q) => x + t * (vj[q] - x))));
		});
		return k;
	};
	for (const faces of cellFaces) {
		const ids = /* @__PURE__ */ new Set();
		for (const fi of faces) {
			const f = mesh.faces[fi];
			for (let q = 0; q < f.length; q++) {
				const i = f[q], j = f[(q + 1) % f.length];
				if (d[i] > 0 !== d[j] > 0) ids.add(cut(i, j));
			}
		}
		if (ids.size < 3) continue;
		const loop = [...ids];
		const c = [
			0,
			1,
			2
		].map((q) => loop.reduce((s, k) => s + positions[k * 3 + q], 0) / loop.length);
		const ang = (k) => {
			const r = [
				0,
				1,
				2
			].map((q) => positions[k * 3 + q] - c[q]);
			return Math.atan2(r[0] * w[0] + r[1] * w[1] + r[2] * w[2], r[0] * u[0] + r[1] * u[1] + r[2] * u[2]);
		};
		loop.sort((x, y) => ang(x) - ang(y));
		for (let q = 1; q + 1 < loop.length; q++) triangles.push(loop[0], loop[q], loop[q + 1]);
	}
	if (!triangles.length) return null;
	return {
		name,
		visible,
		positions,
		triangles,
		values: fields.map((lf, fi) => lf ? values[fi] : null)
	};
}
// tools/cad-runner-cfd.ts
/**
* Camadas do resultado CFD: patches (paredes/corpo, entrada, saída) com a pressão e três cortes
* pelo centro do corpo com a pressão e |U|. Visíveis por omissão: interno — entrada, saída e o corte
* que contém o escoamento; externo — corpo e esse corte.
*/
function cfdView(c, mesh, p, U) {
	const pres = {
		name: "Pressão",
		unit: "Pa",
		field: p,
		ncomp: 1,
		map: (v) => v[0] * c.fluid.rho
	};
	const vel = {
		name: "Velocidade",
		unit: "m/s",
		field: U,
		ncomp: 3,
		map: (v) => Math.hypot(v[0], v[1], v[2])
	};
	const internal = c.regime === "internal";
	const layers = [];
	const add = (l) => {
		if (l) layers.push(l);
	};
	if (internal) {
		add(patchLayer("Paredes", mesh, "walls", [pres, null], false));
		add(patchLayer("Entrada", mesh, "inlet", [pres, vel], true));
		add(patchLayer("Saída", mesh, "outlet", [pres, vel], true));
	} else add(patchLayer("Corpo", mesh, "body", [pres, null], true));
	const show = [
		0,
		1,
		2
	].reduce((m, k) => Math.abs(c.velocity[k]) > Math.abs(c.velocity[m]) ? k : m, 0) === 2 ? 1 : 2;
	const mid = [
		0,
		1,
		2
	].map((k) => (c.bbox.min[k] + c.bbox.max[k]) / 2 * .001);
	for (const k of [
		0,
		1,
		2
	]) {
		const n = [
			0,
			0,
			0
		];
		n[k] = 1;
		add(sliceLayer(`Corte ${"XYZ"[k]} = ${(mid[k] * 1e3).toFixed(1)} mm`, mesh, mid, n, [pres, vel], k === show));
	}
	return {
		fields: [{
			name: pres.name,
			unit: pres.unit
		}, {
			name: vel.name,
			unit: vel.unit
		}],
		modes: [],
		layers
	};
}
/** Diretivas de dicionário do OpenFOAM que executam código (recusadas nos ficheiros recebidos). */
const UNSAFE = /#(codeStream|calc|include|includeEtc|includeFunc|eval)\b|\bcode(Include|Options|Libs)?\s*#?\{/;
async function runOpenfoam(c, dir, log, regenerate) {
	assertCfdCase(c);
	if (regenerate) {
		const stl = {};
		for (const name of Object.keys(c.groups)) stl[name] = readFileSync(join(dir, `constant/triSurface/${name}.stl`), "utf8");
		for (const [p, text] of Object.entries(openfoamCase(c, stl))) {
			mkdirSync(dirname(join(dir, p)), { recursive: true });
			writeFileSync(join(dir, p), text);
		}
	}
	for (const sub of [
		"system",
		"constant",
		"0"
	]) for (const fn of readdirSync(join(dir, sub))) {
		const p = join(dir, sub, fn);
		if (!statSync(p).isFile() || fn.endsWith(".stl")) continue;
		if (UNSAFE.test(readFileSync(p, "utf8"))) throw new Error(`Diretiva não permitida em ${sub}/${fn}`);
	}
	await foam("blockMesh", [], dir, log);
	await foam("surfaceFeatureExtract", [], dir, log);
	await foam("snappyHexMesh", ["-overwrite"], dir, log);
	await foam("checkMesh", [], dir, log).catch(() => log("checkMesh com avisos"));
	const warnings = [];
	try {
		await foam("simpleFoam", [], dir, log);
	} catch (e) {
		if (!/sha1|functionObject|function object/i.test(e.message)) throw e;
		warnings.push("Os function objects falharam nesta instalação do OpenFOAM: cálculo repetido com -noFunctionObjects");
		await foam("simpleFoam", ["-noFunctionObjects"], dir, log);
	}
	const L = readFileSync(join(dir, "log.simpleFoam"), "utf8");
	const conv = /SIMPLE solution converged in (\d+) iterations/.exec(L);
	const iters = [...L.matchAll(/^Time = (\d+)/gm)].length;
	const cells = /cells:\s+(\d+)/.exec(tail(join(dir, "log.checkMesh"), 400))?.[1];
	const summary = [
		["Malha", `${cells ?? "?"} células (snappyHexMesh)`],
		["Iterações", conv ? `${conv[1]} (convergido)` : `${iters} (sem atingir os resíduos pedidos)`],
		["Re", c.reynolds.toExponential(2)]
	];
	if (!conv) warnings.push("O simpleFoam não convergiu para os resíduos pedidos: aumente as iterações ou reveja a malha");
	const metrics = [];
	let view;
	const last = readdirSync(dir).filter((d) => /^\d+(\.\d+)?$/.test(d) && d !== "0").sort((a, b) => Number(a) - Number(b)).at(-1);
	if (last) {
		const pm = join(dir, "constant/polyMesh");
		const mesh = {
			points: readPoints(readFileSync(join(pm, "points"), "utf8")),
			faces: readFaces(readFileSync(join(pm, "faces"), "utf8")),
			owner: readLabels(readFileSync(join(pm, "owner"), "utf8")),
			neighbour: readLabels(readFileSync(join(pm, "neighbour"), "utf8")),
			boundary: readBoundary(readFileSync(join(pm, "boundary"), "utf8"))
		};
		const phi = existsSync(join(dir, last, "phi")) ? readScalarField(readFileSync(join(dir, last, "phi"), "utf8")) : null;
		const pText = readFileSync(join(dir, last, "p"), "utf8");
		const p = readScalarField(pText);
		if (phi && mesh.boundary.has("inlet") && mesh.boundary.has("outlet")) {
			const Qi = -patchFlux(phi, mesh, "inlet");
			const bal = 100 * (patchFlux(phi, mesh, "outlet") - Qi) / Math.max(Math.abs(Qi), 1e-30);
			summary.push(["Caudal de entrada", `${(Qi * 1e3).toPrecision(5)} L/s`], ["Balanço de massa", `${bal.toFixed(3)} %`]);
			metrics.push({
				key: "q",
				label: "Caudal de entrada",
				unit: "L/s",
				value: Qi * 1e3
			});
		}
		if (c.regime === "internal" && mesh.boundary.has("inlet") && mesh.boundary.has("outlet")) {
			const dp = (patchAverage(p, mesh, "inlet") - patchAverage(p, mesh, "outlet")) * c.fluid.rho;
			summary.push(["Queda de pressão", `${dp.toPrecision(5)} Pa`]);
			metrics.push({
				key: "dp",
				label: "Queda de pressão",
				unit: "Pa",
				value: dp
			});
		}
		if (c.regime === "external" && mesh.boundary.has("body")) {
			const F = patchPressureForce(p, mesh, "body", c.fluid.rho);
			const U = Math.hypot(...c.velocity), dir = c.velocity.map((x) => x / U);
			const drag = F[0] * dir[0] + F[1] * dir[1] + F[2] * dir[2];
			const ax = [
				0,
				1,
				2
			].reduce((m, k) => Math.abs(dir[k]) > Math.abs(dir[m]) ? k : m, 0);
			const Aref = [
				0,
				1,
				2
			].map((k) => (c.bbox.max[k] - c.bbox.min[k]) * .001).filter((_, k) => k !== ax).reduce((a, b) => a * b, 1);
			const cd = drag / (.5 * c.fluid.rho * U * U * Aref);
			summary.push(["Força de pressão no corpo (N)", F.map((x) => x.toPrecision(4)).join(" · ")], ["Arrasto de pressão", `${drag.toPrecision(4)} N (Cd ≈ ${cd.toFixed(3)}, área ${(Aref * 1e6).toFixed(0)} mm²)`]);
			metrics.push({
				key: "drag",
				label: "Arrasto de pressão",
				unit: "N",
				value: drag
			}, {
				key: "cd",
				label: "Cd (pressão)",
				unit: "",
				value: cd
			});
			warnings.push("Força calculada só com a pressão: falta a parcela viscosa (use o function object forces/wallShearStress do OpenFOAM)");
		}
		try {
			view = cfdView(c, mesh, readField(pText), readField(readFileSync(join(dir, last, "U"), "utf8")));
		} catch (e) {
			warnings.push(`Campos para o 3D não lidos: ${e.message}`);
		}
	}
	const nCells = Number(cells) || 0;
	return {
		ok: true,
		physics: "cfd",
		solver: "OpenFOAM simpleFoam",
		summary,
		warnings,
		view,
		metrics,
		cells: nCells,
		log: L.split(/\r?\n/).slice(-30).join("\n")
	};
}
async function runSu2(c, dir, log, regenerate) {
	assertCfdCase(c);
	const t = tools();
	if (!t.gmsh) throw new Error("Gmsh não encontrado");
	if (!t.su2) throw new Error("SU2 não encontrado (https://su2code.github.io, ou defina CAD_SU2)");
	if (regenerate) writeFileSync(join(dir, "case.cfg"), su2Config(c));
	await gmshMesh(c, dir, log, {
		kind: "su2",
		regenerate
	});
	await run(t.su2.path, ["case.cfg"], dir, "log.su2", log);
	const { summary: hs, metrics } = su2History(existsSync(join(dir, "history.csv")) ? readFileSync(join(dir, "history.csv"), "utf8") : "");
	return {
		ok: true,
		physics: "cfd",
		solver: "SU2",
		summary: [
			hs[0],
			["Re", c.reynolds.toExponential(2)],
			...hs.slice(1)
		],
		warnings: [],
		metrics,
		cells: Number(/NELEM=\s*(\d+)/.exec(readFileSync(join(dir, "mesh.su2"), "utf8").slice(0, 400))?.[1] ?? 0),
		log: tail(join(dir, "log.su2"))
	};
}
/**
* Resumo do history.csv do SU2: iterações (linhas de dados) e, da última linha, os coeficientes,
* caudais, quedas de pressão e o resíduo de pressão; métricas CD/CL, dp, caudal mássico e rms[P].
*/
function su2History(text) {
	const hist = text.trim() ? text.trim().split(/\r?\n/) : [];
	const summary = [["Iterações", String(Math.max(0, hist.length - 1))]];
	const metrics = [];
	if (hist.length > 1) {
		const h = hist[0].split(",").map((x) => x.replace(/"/g, "").trim()), v = hist.at(-1).split(",");
		h.forEach((k, i) => {
			if (!/rms\[P\]|^C[DL]$|Press|Massflow|Drop/i.test(k) || v[i] === void 0) return;
			summary.push([k, v[i].trim()]);
			if (/^C[DL]$/i.test(k)) metrics.push({
				key: k.toLowerCase(),
				label: k,
				unit: "",
				value: Number(v[i])
			});
			if (/Pressure_Drop/i.test(k)) metrics.push({
				key: "dp",
				label: "Queda de pressão",
				unit: "Pa",
				value: Math.abs(Number(v[i]))
			});
			if (/Massflow/i.test(k) && !metrics.some((m) => m.key === "mdot")) metrics.push({
				key: "mdot",
				label: "Caudal mássico",
				unit: "kg/s",
				value: Math.abs(Number(v[i]))
			});
		});
		const rms = h.findIndex((k) => /rms\[P\]/i.test(k));
		if (rms >= 0 && v[rms] !== void 0) metrics.push({
			key: "rmsP",
			label: "Resíduo RMS de pressão (log10)",
			unit: "",
			value: Number(v[rms])
		});
	}
	return {
		summary,
		metrics
	};
}
// tools/cad-runner.ts
async function runOnce(c, dir, log, regenerate) {
	return c.physics === "fem" ? runFem(c, dir, log, regenerate) : c.solver === "openfoam" ? runOpenfoam(c, dir, log, regenerate) : runSu2(c, dir, log, regenerate);
}
/** Caso com a malha engrossada pelo fator `k` (tamanhos × k; refinamento por curvatura ÷ k). */
function coarsened(c, k) {
	if (c.physics === "fem") {
		const curv = c.mesh.curvature > 0 ? Math.max(4, Math.round(c.mesh.curvature / k)) : 0;
		const curves = c.mesh.curves?.map((cv) => {
			const n = Math.max(1, Math.round(cv.n / k));
			const B = cv.progression ? cv.progression ** Math.max(0, cv.n - 1) : 1;
			return {
				...cv,
				n,
				...cv.progression ? { progression: n > 1 ? B ** (1 / (n - 1)) : 1 } : {}
			};
		});
		return {
			...c,
			mesh: {
				...c.mesh,
				size: c.mesh.size * k,
				minSize: c.mesh.minSize * k,
				curvature: curv,
				local: c.mesh.local.map((l) => ({
					...l,
					size: l.size * k
				})),
				...curves ? { curves } : {}
			}
		};
	}
	return {
		...c,
		mesh: {
			...c.mesh,
			size: c.mesh.size * k
		}
	};
}
/**
* Só a malha (pré-visualização, como no Femap antes de exportar): corre o Gmsh no caso FEM de uma
* pasta, confere os grupos e as seeds com o CAD e devolve a qualidade e a superfície da malha.
*/
async function previewMesh(dir, log = () => {}) {
	const t0 = Date.now();
	const c = JSON.parse(readFileSync(join(dir, "case.json"), "utf8"));
	if (c.format !== "cadp-sim-case" || c.physics !== "fem") throw new Error("A pré-visualização da malha é para estudos FEM");
	const t = tools();
	if (!t.gmsh) throw new Error("Gmsh não encontrado (https://gmsh.info, ou defina CAD_GMSH)");
	const msh = await gmshMesh(c, dir, log, {
		kind: "fem",
		regenerate: true,
		preview: true
	});
	const warnings = checkGroups(c, msh);
	const p = meshPreview(c, msh);
	warnings.push(...p.quality.notes);
	if (c.mesh.order === 2) p.summary.push(["Ordem", "pré-visualização em elementos de ordem 1 (mais rápida, os mesmos cantos); a análise usa ordem 2"]);
	return {
		ok: true,
		physics: "fem",
		solver: `Gmsh ${t.gmsh.version ?? ""} — pré-visualização da malha`.trim(),
		summary: p.summary,
		warnings,
		view: p.view,
		quality: p.quality,
		metrics: [],
		cells: p.quality.elements,
		hypotheses: c.hypotheses,
		log: tail(join(dir, "log.gmsh")),
		seconds: (Date.now() - t0) / 1e3
	};
}
/**
* Varrimento: posição da malha pedida (nível 0) nos passos corridos. O limite de elementos pode parar o
* varrimento antes dela (muitos níveis grossos e malha pedida muito fina): sem ela não há erro da malha pedida.
*/
function sweepBaseIndex(steps, maxCells) {
	const k = steps.findIndex((x) => x.level === 0);
	if (k < 0) throw new Error(`Varrimento: a malha pedida (nível 0) passaria de ${maxCells.toExponential(1)} elementos — aumente o tamanho pedido, o limite de elementos ou use menos níveis`);
	return k;
}
/** Corre o caso de uma pasta (case.json + model.brep [+ STL]). `regenerate`: refaz os ficheiros dos solvers a partir do caso. */
async function runCase(dir, log = () => {}, regenerate = false, opts = {}) {
	const t0 = Date.now();
	const c = JSON.parse(readFileSync(join(dir, "case.json"), "utf8"));
	if (c.format !== "cadp-sim-case") throw new Error("case.json inválido");
	let r;
	const extra = [];
	const prepare = (k, name) => {
		const sub = join(dir, name);
		mkdirSync(sub, { recursive: true });
		const ck = coarsened(c, k);
		writeFileSync(join(sub, "case.json"), JSON.stringify(ck));
		writeFileSync(join(sub, "model.brep"), readFileSync(join(dir, "model.brep")));
		if (existsSync(join(dir, "constant/triSurface"))) {
			mkdirSync(join(sub, "constant/triSurface"), { recursive: true });
			for (const fn of readdirSync(join(dir, "constant/triSurface"))) if (fn.endsWith(".stl")) writeFileSync(join(sub, "constant/triSurface", fn), readFileSync(join(dir, "constant/triSurface", fn)));
		}
		return {
			sub,
			ck
		};
	};
	if (opts.convergence?.sweep) {
		const { ratio } = opts.convergence;
		const n = Math.round(opts.convergence.sweep), maxCells = opts.convergence.maxCells ?? 15e5;
		if (!(n >= 1 && n <= 4)) throw new Error("Varrimento: entre 1 e 4 níveis para cada lado");
		if (!(ratio >= 1.1 && ratio <= 3)) throw new Error("Razão de refinamento fora de [1,1; 3]");
		const runs = [];
		const steps = [];
		const all = [];
		let metric = opts.convergence.metric, stop;
		for (let k = n; k >= -n; k--) {
			if (runs.length && runs.at(-1).cells * ratio ** 3 > maxCells) {
				stop = `as malhas abaixo de ${steps.at(-1).size.toPrecision(3)} mm passariam de ${maxCells.toExponential(1)} elementos`;
				break;
			}
			const { sub, ck } = prepare(ratio ** k, `nivel${k >= 0 ? "+" : ""}${k}`);
			log(`— nível ${k > 0 ? "+" : ""}${k} (tamanho ${ck.mesh.size.toPrecision(3)} mm)`);
			const tk = Date.now();
			const r1 = await runOnce(ck, sub, log, true);
			runs.push(r1);
			all.push({
				level: k,
				size: ck.mesh.size,
				cells: r1.cells,
				seconds: (Date.now() - tk) / 1e3,
				metrics: r1.metrics
			});
			metric ??= r1.metrics.find((x) => x.key.startsWith("probe"))?.key ?? r1.metrics[0]?.key;
			steps.push({
				level: k,
				size: ck.mesh.size,
				cells: r1.cells,
				value: r1.metrics.find((x) => x.key === metric)?.value ?? NaN
			});
		}
		if (runs.length < 3) throw new Error(`Varrimento: só ${runs.length} malha(s) cabem no limite de ${maxCells.toExponential(1)} elementos — aumente o tamanho pedido`);
		const report = convergenceReport(ratio, runs.slice(-3).reverse().map((x, i) => ({
			cells: x.cells,
			size: steps[steps.length - 1 - i].size,
			metrics: x.metrics
		})));
		const row = report.rows.find((x) => x.key === metric);
		const k0 = sweepBaseIndex(steps, maxCells);
		const base = steps[k0].value;
		const values = steps.map((x) => x.value).filter(Number.isFinite);
		report.levels = all;
		report.setup = {
			mode: "sweep",
			ratio,
			levels: n,
			metric
		};
		report.sweep = {
			metric: metric ?? "",
			levels: n,
			steps,
			monotonic: isMonotonic(values),
			base,
			baseError: row && Number.isFinite(row.gci.extrapolated) ? Math.abs((base - row.gci.extrapolated) / row.gci.extrapolated) : void 0,
			stop
		};
		report.hypotheses.push(`Varrimento de ${steps.length} malhas (tamanho h·r^k, k = ${n} … ${steps.at(-1).level}, r = ${ratio}); GCI e extrapolação pelas três mais finas; erro da malha pedida = |f(h) − f extrapolado| / |f extrapolado|`);
		const baseRun = runs[k0];
		r = {
			...baseRun,
			convergence: report,
			warnings: [
				...baseRun.warnings,
				...stop ? [`Varrimento incompleto: ${stop}`] : [],
				...report.sweep.monotonic ? [] : ["A grandeza não varia de forma monotónica com a malha: veja se o ponto está junto a uma singularidade (canto vivo, apoio, carga)"],
				...(row?.gci.notes ?? []).map((x) => `${row.label}: ${x}`)
			]
		};
	} else if (opts.convergence?.target !== void 0) {
		const { ratio, target } = opts.convergence;
		const maxLevels = Math.min(8, Math.max(3, opts.convergence.maxLevels ?? 5)), maxCells = opts.convergence.maxCells ?? 15e5;
		if (!(ratio >= 1.1 && ratio <= 3)) throw new Error("Razão de refinamento fora de [1,1; 3]");
		if (!(target > 0 && target < 1)) throw new Error("GCI alvo fora de ]0; 1[ (fração, ex. 0,01 = 1 %)");
		const runs = [];
		const steps = [];
		const all = [];
		let metric = opts.convergence.metric;
		let achieved = false, stop = "";
		for (let k = 0; k < maxLevels; k++) {
			const { sub, ck } = prepare(ratio ** -k, `nivel${k + 1}`);
			log(`— nível ${k + 1} (tamanho ${ck.mesh.size.toPrecision(3)} mm)`);
			const tk = Date.now();
			const r1 = await runOnce(ck, sub, log, true);
			runs.push(r1);
			all.push({
				level: -k,
				size: ck.mesh.size,
				cells: r1.cells,
				seconds: (Date.now() - tk) / 1e3,
				metrics: r1.metrics
			});
			metric ??= r1.metrics.find((x) => x.key.startsWith("probe"))?.key ?? r1.metrics[0]?.key;
			const val = r1.metrics.find((x) => x.key === metric)?.value ?? NaN;
			let g;
			if (runs.length >= 3) {
				const [f3, f2, f1] = runs.slice(-3).map((x) => x.metrics.find((y) => y.key === metric)?.value ?? NaN);
				const [n3, n2, n1] = runs.slice(-3).map((x) => x.cells);
				g = gci([
					n1,
					n2,
					n3
				], [
					f1,
					f2,
					f3
				]);
			}
			steps.push({
				level: k + 1,
				size: ck.mesh.size,
				cells: r1.cells,
				value: val,
				gci: g?.gciFine,
				behaviour: g?.behaviour
			});
			if (g && g.behaviour === "monotonic" && g.gciFine <= target) {
				achieved = true;
				stop = `GCI ${(100 * g.gciFine).toFixed(2)} % ≤ ${(100 * target).toFixed(2)} %`;
				break;
			}
			if (g?.behaviour === "converged") {
				achieved = true;
				stop = "valores iguais nas duas malhas mais finas";
				break;
			}
			if (r1.cells * ratio ** 3 > maxCells) {
				stop = `a malha seguinte passaria de ${maxCells.toExponential(1)} células`;
				break;
			}
		}
		if (!stop) stop = `atingido o máximo de ${maxLevels} malhas`;
		const last = runs.slice(-3).reverse();
		const report = last.length === 3 ? convergenceReport(ratio, last.map((x) => ({
			cells: x.cells,
			size: NaN,
			metrics: x.metrics
		}))) : {
			ratio,
			meshes: [],
			rows: [],
			hypotheses: []
		};
		report.meshes = last.map((x, i) => ({
			cells: x.cells,
			size: steps[steps.length - 1 - i].size
		}));
		report.levels = all;
		report.setup = {
			mode: "auto",
			ratio,
			target,
			levels: maxLevels,
			metric
		};
		report.auto = {
			target,
			metric: metric ?? "",
			achieved,
			stop,
			steps
		};
		const fine = runs.at(-1);
		r = {
			...fine,
			convergence: report,
			warnings: [
				...fine.warnings,
				...achieved ? [] : [`Convergência não atingida: ${stop}`],
				...report.rows.filter((x) => x.key === metric).flatMap((x) => x.gci.notes.map((n) => `${x.label}: ${n}`))
			]
		};
	} else if (opts.convergence) {
		const ratio = opts.convergence.ratio;
		if (!(ratio >= 1.1 && ratio <= 3)) throw new Error("Razão de refinamento fora de [1,1; 3]");
		const runs = [];
		const all = [];
		for (const lvl of [
			2,
			1,
			0
		]) {
			const { sub, ck } = prepare(ratio ** lvl, `malha${lvl + 1}`);
			log(`— malha ${lvl + 1} de 3 (tamanho ${ck.mesh.size.toPrecision(3)} mm)`);
			const tk = Date.now();
			runs[lvl] = await runOnce(ck, sub, log, true);
			all.push({
				level: lvl,
				size: ck.mesh.size,
				cells: runs[lvl].cells,
				seconds: (Date.now() - tk) / 1e3,
				metrics: runs[lvl].metrics
			});
		}
		const report = convergenceReport(ratio, runs.map((x, i) => ({
			cells: x.cells,
			size: c.mesh.size * ratio ** i,
			metrics: x.metrics
		})));
		report.levels = all;
		report.setup = {
			mode: "three",
			ratio
		};
		r = {
			...runs[0],
			convergence: report,
			warnings: [...runs[0].warnings, ...report.rows.flatMap((x) => x.gci.notes.map((n) => `${x.label}: ${n}`))]
		};
	} else if (opts.adaptive) {
		const { target } = opts.adaptive;
		if (c.physics !== "fem") throw new Error("Refinamento adaptativo: só no FEM");
		if (!(target > 0 && target < 1)) throw new Error("Erro alvo fora de ]0; 1[ (fração, ex. 0,05 = 5 %)");
		const why = zzIneligible(c);
		if (why) throw new Error(`Refinamento adaptativo indisponível: ${why}`);
		const maxLevels = Math.min(6, Math.max(2, Math.round(opts.adaptive.maxLevels ?? 4))), maxCells = opts.adaptive.maxCells ?? 15e5;
		const steps = [];
		let last, est, prevMesh;
		let achieved = false, stop = "";
		for (let k = 0; k < maxLevels; k++) {
			const { sub, ck } = prepare(1, `adapt${k + 1}`);
			const fk = ck;
			if (est && prevMesh) {
				writeFileSync(join(sub, "bgm.pos"), bgmPos(prevMesh, est.elements));
				fk.mesh.background = true;
				writeFileSync(join(sub, "case.json"), JSON.stringify(fk));
			}
			log(`— nível adaptativo ${k + 1}${est ? ` (η anterior ${(100 * est.eta).toFixed(2)} %)` : ""}`);
			last = await runOnce(fk, sub, log, true);
			prevMesh = parseMsh(readFileSync(join(sub, "mesh.msh")));
			est = zzEstimate(fk, prevMesh, parseFrd(readFileSync(join(sub, "job.frd"), "utf8")).blocks, target);
			steps.push({
				cells: last.cells,
				eta: est.eta
			});
			if (est.eta <= target) {
				achieved = true;
				stop = `η ${(100 * est.eta).toFixed(2)} % ≤ ${(100 * target).toFixed(2)} %`;
				break;
			}
			if (est.elements.reduce((a, x) => a + (x.h / x.hNew) ** 3, 0) > maxCells) {
				stop = `a malha seguinte passaria de ${maxCells.toExponential(1)} elementos`;
				break;
			}
			if (k > 0 && est.eta >= steps[k - 1].eta * .98) {
				stop = "o erro deixou de baixar (tamanho mínimo ou singularidade)";
				break;
			}
		}
		if (!stop) stop = `atingido o máximo de ${maxLevels} malhas`;
		const fine = last;
		extra.push(`Refinamento adaptativo (Zienkiewicz–Zhu 1987): erro em energia η = ‖σ* − σh‖ / √(‖σh‖² + ‖σ* − σh‖²), com σ* as tensões nodais médias do CalculiX; tamanhos novos h·(erro do elemento / erro admissível)^(−1/p), limitados a [0,2; 2]·h e ao tamanho global pedido. ${steps.length} malha(s): ${stop}.`);
		r = {
			...fine,
			summary: [...fine.summary, ["Erro estimado (ZZ)", steps.map((x, i) => `${i + 1}: ${(100 * x.eta).toFixed(2)} % (${x.cells} el.)`).join(" · ")]],
			warnings: [...fine.warnings, ...achieved ? [] : [`Refinamento adaptativo: erro alvo ${(100 * target).toFixed(2)} % não atingido — ${stop}`]]
		};
	} else r = await runOnce(c, dir, log, regenerate);
	const res = {
		...r,
		summary: [...r.summary],
		hypotheses: [...c.hypotheses, ...extra],
		seconds: (Date.now() - t0) / 1e3
	};
	writeFileSync(join(dir, "results.json"), JSON.stringify(res));
	return res;
}
/**
* Polar de um perfil no XFOIL. Os comandos são gerados a partir do pedido validado (só números e
* códigos NACA). Algumas compilações (ex.: Debian/Ubuntu 6.99) ativam exceções de vírgula flutuante e
* abortam no modo viscoso: CAD_XFOIL_PRELOAD aponta para uma biblioteca que as desliga (ver LEIA-ME).
*/
async function runXfoil(req, log = () => {}) {
	const t0 = Date.now();
	const c = xfoilCommands(req);
	const x = tools().xfoil;
	if (!x) throw new Error("XFOIL não encontrado (https://web.mit.edu/drela/Public/web/xfoil/, apt install xfoil, ou defina CAD_XFOIL)");
	const dir = mkdtempSync(join(tmpdir(), "cad-xfoil-"));
	if (jobState.current) jobState.current.dir = dir;
	try {
		for (const [p, text] of Object.entries(c.files)) writeFileSync(join(dir, p), text);
		log(`$ ${x.path} < comandos (${c.request.alpha.from}…${c.request.alpha.to}°, Re ${c.request.re})`);
		const env = {
			...process.env,
			...x.preload ? { LD_PRELOAD: x.preload } : {}
		};
		const xf = (stdin, seconds) => new Promise((ok, fail) => {
			if (jobState.current?.cancelled) {
				fail(new CancelledError(jobState.current.cancelled));
				return;
			}
			const p = spawn(x.path, [], {
				cwd: dir,
				env
			});
			const job = jobState.current;
			if (job) job.child = p;
			const done = () => {
				clearTimeout(timer);
				if (job?.child === p) job.child = void 0;
			};
			let tailText = "", total = 0, stopped = "";
			const take = (b) => {
				total += b.length;
				tailText = (tailText + b.toString()).slice(-2e4);
				if (total > 5e7 && !stopped) {
					stopped = "saída descontrolada (camada-limite divergente, NaN)";
					p.kill("SIGKILL");
				}
			};
			p.stdout.on("data", take);
			p.stderr.on("data", take);
			const timer = setTimeout(() => {
				stopped = `não terminou em ${seconds} s`;
				p.kill("SIGKILL");
			}, seconds * 1e3);
			p.on("error", (e) => {
				done();
				fail(/* @__PURE__ */ new Error(`xfoil: ${e.message}`));
			});
			p.on("close", () => {
				done();
				if (job?.cancelled) {
					fail(new CancelledError(job.cancelled));
					return;
				}
				ok(stopped ? `${tailText}\n[XFOIL parado: ${stopped}]` : tailText);
			});
			p.stdin.end(stdin);
		});
		const nA = Math.abs(c.request.alpha.to - c.request.alpha.from) / c.request.alpha.step + 1;
		const limit = Math.round(30 + 3 * nA);
		const out = await xf(c.stdin, limit);
		const file = join(dir, "polar.txt");
		let polar = existsSync(file) ? parsePolar(readFileSync(file, "utf8")) : [];
		let retried = 0;
		const first = polar.length ? polarSummary(polar, c.request).missing : [];
		if (first.length) {
			log(`XFOIL: segunda passagem para α = ${first.join(", ")}°`);
			await xf(xfoilRetryCommands(c.request, first, polar.map((p) => p.alpha)).stdin, Math.round(30 + 6 * first.length));
			const f2 = join(dir, "polar2.txt");
			const extra = existsSync(f2) ? parsePolar(readFileSync(f2, "utf8")).filter((p) => first.some((m) => Math.abs(m - p.alpha) < .001)) : [];
			retried = extra.length;
			polar = [...polar, ...extra].sort((a, b) => a.alpha - b.alpha);
		}
		if (!polar.length) {
			const fpe = /SIGFPE|Floating-point exception/i.test(out);
			throw new Error(fpe ? "O XFOIL abortou com uma exceção de vírgula flutuante (compilação com FPE ativas): defina CAD_XFOIL_PRELOAD (ver LEIA-ME)" : `O XFOIL não produziu nenhum ponto da polar:\n${out.split(/\r?\n/).slice(-12).join("\n")}`);
		}
		const summary = polarSummary(polar, c.request);
		const warnings = [];
		if (retried) warnings.push(`${retried} ângulo(s) obtidos numa segunda passagem (aproximação a partir do vizinho convergido, +10 painéis): confirmar a continuidade da polar`);
		if (summary.missing.length) warnings.push(`Sem convergência em α = ${summary.missing.join(", ")}° (omitidos)`);
		if (summary.clMax === null) warnings.push("CLmax não atingido na gama pedida");
		if (c.request.mach > .5) warnings.push("Mach > 0,5: verificar se há escoamento supersónico local (Cp mínimo)");
		const name = "naca" in c.request.airfoil ? `NACA ${c.request.airfoil.naca}` : c.request.airfoil.name;
		return {
			ok: true,
			solver: x.version,
			airfoil: name,
			re: c.request.re,
			mach: c.request.mach,
			ncrit: c.request.ncrit,
			polar,
			summary,
			warnings,
			hypotheses: XFOIL_HYPOTHESES,
			seconds: (Date.now() - t0) / 1e3,
			log: out.split(/\r?\n/).slice(-20).join("\n")
		};
	} finally {
		if (!process.env.CAD_KEEP) safeRm(dir);
	}
}
/** Pedido da aplicação: o caso, a geometria e (CFD/OpenFOAM) as superfícies STL de cada patch. */
/** Limites pedidos pelo browser (s): ignora valores inválidos e corta nos máximos (malha 2 h, solve 7 dias). */
function jobLimits(body) {
	const lim = (v, max) => {
		const n = Number(v);
		return Number.isFinite(n) && n > 0 ? Math.min(n, max) : void 0;
	};
	const out = {};
	const mt = lim(body.meshTimeout, 7200), st = lim(body.solveTimeout, 604800);
	if (mt !== void 0) out.meshTimeout = mt;
	if (st !== void 0) out.solveTimeout = st;
	return out;
}
function serve(port = 8765, token = randomBytes(12).toString("hex")) {
	const stale = sweepStale();
	if (stale.length) console.log(`Apagadas ${stale.length} pasta(s) temporária(s) antigas`);
	let busy = false;
	const server = createServer(async (req, res) => {
		res.setHeader("Access-Control-Allow-Origin", req.headers.origin ?? "*");
		res.setHeader("Access-Control-Allow-Headers", "content-type, x-cad-token");
		res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
		res.setHeader("Access-Control-Allow-Private-Network", "true");
		res.setHeader("Vary", "Origin");
		if (req.method === "OPTIONS") {
			res.writeHead(204).end();
			return;
		}
		const send = (code, body) => {
			res.writeHead(code, { "content-type": "application/json" });
			res.end(JSON.stringify(body));
		};
		if (req.headers["x-cad-token"] !== token) {
			send(401, { error: "Token do agente em falta ou errado" });
			return;
		}
		if (req.method === "GET" && req.url === "/status") {
			send(200, {
				ok: true,
				tools: tools(true),
				busy
			});
			return;
		}
		if (req.method === "GET" && req.url === "/job") {
			send(200, jobState.current ? {
				busy: true,
				elapsed: (Date.now() - jobState.current.start) / 1e3,
				tail: jobState.current.tail.slice(-4e3),
				cancelled: jobState.current.cancelled
			} : { busy: false });
			return;
		}
		if (req.method === "POST" && req.url === "/cancel") {
			send(200, {
				ok: true,
				cancelled: cancelJob("Parado pelo utilizador")
			});
			return;
		}
		if (req.method !== "POST" || req.url !== "/run" && req.url !== "/xfoil" && req.url !== "/mesh") {
			send(404, { error: "Pedido desconhecido" });
			return;
		}
		if (busy) {
			send(409, { error: "O agente está ocupado com outro cálculo" });
			return;
		}
		busy = true;
		const chunks = [];
		let size = 0;
		try {
			for await (const ch of req) {
				size += ch.length;
				if (size > 2e8) {
					busy = false;
					send(413, { error: "Pedido demasiado grande" });
					return;
				}
				chunks.push(ch);
			}
		} catch {
			busy = false;
			if (!res.headersSent) send(400, { error: "Pedido interrompido" });
			return;
		}
		const job = {
			start: Date.now(),
			tail: ""
		};
		jobState.current = job;
		res.on("close", () => {
			if (!res.writableFinished && jobState.current === job) cancelJob("Pedido fechado pelo cliente");
		});
		const log = (s) => {
			console.log(s);
			job.tail = (job.tail + s + "\n").slice(-2e4);
		};
		const fail = (e, extra = {}) => e instanceof CancelledError ? send(499, {
			error: `Cancelado: ${e.message}`,
			cancelled: true
		}) : send(500, {
			error: e.message,
			...extra
		});
		if (req.url === "/xfoil") {
			try {
				send(200, await runXfoil(JSON.parse(Buffer.concat(chunks).toString("utf8")), log));
			} catch (e) {
				fail(e);
			} finally {
				busy = false;
				jobState.current = null;
			}
			return;
		}
		let dir = "";
		try {
			dir = mkdtempSync(join(tmpdir(), "cad-run-"));
			job.dir = dir;
			const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
			Object.assign(job, jobLimits(body));
			if (body.case?.format !== "cadp-sim-case" || typeof body.brep !== "string") throw new Error("Pedido inválido");
			writeFileSync(join(dir, "case.json"), JSON.stringify(body.case));
			writeFileSync(join(dir, "model.brep"), body.brep);
			if (body.stl) {
				mkdirSync(join(dir, "constant/triSurface"), { recursive: true });
				for (const [name, text] of Object.entries(body.stl)) {
					if (!/^[A-Za-z0-9_]+$/.test(name)) throw new Error(`Nome de patch inválido: ${name}`);
					writeFileSync(join(dir, `constant/triSurface/${name}.stl`), text);
				}
			}
			const cv = body.convergence;
			const fin = (x) => x === void 0 || x === null ? void 0 : Number.isFinite(Number(x)) ? Number(x) : void 0;
			const conv = cv && Number.isFinite(Number(cv.ratio)) ? {
				ratio: Number(cv.ratio),
				target: fin(cv.target),
				metric: typeof cv.metric === "string" ? cv.metric : void 0,
				maxLevels: fin(cv.maxLevels),
				maxCells: fin(cv.maxCells),
				sweep: fin(cv.sweep)
			} : void 0;
			const av = body.adaptive;
			const ad = av && Number.isFinite(Number(av.target)) ? {
				target: Number(av.target),
				maxLevels: fin(av.maxLevels),
				maxCells: fin(av.maxCells)
			} : void 0;
			send(200, req.url === "/mesh" ? await previewMesh(dir, log) : await runCase(dir, log, true, {
				convergence: conv,
				adaptive: ad
			}));
		} catch (e) {
			fail(e, dir ? { log: tail(join(dir, "log.ccx")) || tail(join(dir, "log.gmsh")) } : {});
		} finally {
			busy = false;
			jobState.current = null;
			if (dir && !process.env.CAD_KEEP) safeRm(dir);
		}
	});
	server.listen(port, "127.0.0.1");
	return {
		server,
		token,
		port
	};
}
/**
* Fecho ordenado do agente (fecho da aplicação, Ctrl+C): mata a árvore do solver em curso (Gmsh, ccx,
* aster…) e apaga a pasta do job antes de sair — um kill direto ao agente deixava-os órfãos.
*/
function shutdown(exit = (code) => process.exit(code)) {
	const job = jobState.current;
	cancelJob("Agente a fechar");
	if (job?.dir && !process.env.CAD_KEEP) safeRm(job.dir);
	exit(0);
}
if (process.argv[1] && /cad-runner\.(m?js|ts)$/.test(process.argv[1])) {
	const args = process.argv.slice(2);
	if (args[0] === "--status") console.log(JSON.stringify(tools(true), null, 2));
	else if (args[0] === "--serve") {
		const port = Number(args[args.indexOf("--port") + 1]) || 8765;
		const { token } = serve(port, process.env.CAD_TOKEN);
		process.on("SIGINT", () => shutdown());
		process.on("SIGTERM", () => shutdown());
		console.log(`Agente CAD a escutar em http://127.0.0.1:${port}\nToken (copie para a aplicação, Simulação → Agente local): ${token}\nSolvers: ${JSON.stringify(tools())}`);
	} else if (args[0]) {
		const ri = args.indexOf("--convergence"), ai = args.indexOf("--adaptive");
		const opts = ri > 0 ? { convergence: { ratio: Number(args[ri + 1]) || 1.5 } } : ai > 0 ? { adaptive: { target: Number(args[ai + 1]) || .05 } } : {};
		runCase(resolve(args[0]), (s) => console.log(s), args.includes("--regenerate"), opts).then((r) => {
			for (const [k, v] of r.summary) console.log(`${k}: ${v}`);
			for (const x of r.convergence?.rows ?? []) console.log(`${x.label}: ${x.values.map((v) => v.toPrecision(5)).join(" / ")} → extrapolado ${x.gci.extrapolated.toPrecision(5)} ${x.unit}, p = ${x.gci.p.toFixed(2)}, GCI = ${(100 * x.gci.gciFine).toFixed(2)} %`);
			for (const w of r.warnings) console.log(`Aviso: ${w}`);
		}).catch((e) => {
			console.error(e.message);
			process.exit(1);
		});
	} else console.log("Uso: node cad-runner.mjs <pasta-do-caso> | --serve [--port 8765] | --status");
}
export { coarsened, gmshError, jobLimits, previewMesh, runCase, runXfoil, safeRm, serve, shutdown, sweepBaseIndex, sweepStale, tools };
