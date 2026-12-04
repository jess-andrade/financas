import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';

// Keep literal code and Brazilian currency intact while accepting common TeX delimiters.
function mathDelimiters(source:string) {
  return source.split(/(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`+[^`\n]*?`+)/g)
    .map((part,index)=>index%2 ? part : part.replace(/R\$/g,'R\\$')
      .replace(/\\\[([\s\S]*?)\\\]/g,(_,body:string)=>'\n$$\n'+body.trim()+'\n$$\n')
      .replace(/\\\((.+?)\\\)/g,(_,body:string)=>'$'+body+'$')).join('');
}

export default function AnswerMarkdown({text}:{text:string}) {
  return <div className="chat-prose"><Markdown skipHtml remarkPlugins={[remarkGfm,remarkMath]}
    rehypePlugins={[[rehypeKatex,{trust:false,maxSize:12,maxExpand:500}]]}
    components={{
      img:({alt})=>alt||null,
      a:({href,children})=>/^https?:\/\//i.test(href??'')
        ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <>{children}</>,
      table:({children})=><div className="chat-table"><table>{children}</table></div>,
    }}>{mathDelimiters(text)}</Markdown></div>;
}
