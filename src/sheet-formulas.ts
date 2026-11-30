const aliases:Record<string,string>={SOMA:'SUM',MÉDIA:'AVERAGE',MÁXIMO:'MAX',MÍNIMO:'MIN',SE:'IF',
  'CONT.SE':'COUNTIF',SOMASE:'SUMIF',ARRED:'ROUND',PROCV:'VLOOKUP'};

export function normalizeFormula(input:string){
  return input.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'|[\p{L}][\p{L}.]*(?=\s*\()|;/gu,token=>{
    if(token===';')return ',';
    return aliases[token.toUpperCase()]??token;
  });
}
