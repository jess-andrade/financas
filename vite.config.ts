import {defineConfig,loadEnv} from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import {invite} from './api/invite.js';
export default defineConfig(({mode})=>{
  const vars=loadEnv(mode,process.cwd(),'');
  return {plugins:[react(),tailwind(),{
    name:'financas-local-admin',
    configureServer(server){
      server.middlewares.use('/api/invite',async(req,res)=>{
        res.setHeader('Content-Type','application/json; charset=utf-8');
        try{
          let raw='';
          for await(const chunk of req){raw+=chunk;if(raw.length>8_192)throw new Error('Corpo muito grande.');}
          const answer=await invite({method:req.method,authorization:req.headers.authorization,body:JSON.parse(raw||'{}')},vars);
          res.statusCode=answer.status;res.end(JSON.stringify(answer.body));
        }catch{res.statusCode=400;res.end(JSON.stringify({error:'Solicitação inválida.'}));}
      });
    }
  }]};
});
