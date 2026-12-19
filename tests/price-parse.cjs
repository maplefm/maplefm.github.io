// The one reader of typed meso amounts (assets/board.js parseMesos): clear amounts are read, anything a person could
// mean two ways is refused. Run: node tests/price-parse.cjs assets/board.js
const fs=require("fs"), src=fs.readFileSync(process.argv[2],"utf8");
const i=src.indexOf("  function parseMesos(t) {"), j=src.indexOf("\n  }\n",i)+4; const f=new Function(src.slice(i,j)+"; return parseMesos;")();
const cases=[["1500000",1500000],["1,500,000",1500000],["1.5m",1500000],["1.5M",1500000],["500k",500000],["2b",2e9],[" 25m ",25e6],["1,234,567",1234567],["1,5m",NaN],["2.000.000",NaN],["1,50,000",NaN],["abc",NaN],["-5m",NaN],["",NaN],["12,34",NaN],["0.5k",500],["999999999",999999999]];
let bad=0; cases.forEach(([t,w])=>{ const g=f(t); const ok=(isNaN(w)&&isNaN(g))||g===w; if(!ok) bad++; console.log((ok?"ok   ":"FAIL ")+JSON.stringify(t)+" -> "+g+(ok?"":" want "+w)); }); console.log(bad?bad+" failed":"all "+cases.length+" passed"); process.exit(bad?1:0);
