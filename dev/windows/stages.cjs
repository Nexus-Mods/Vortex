const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module')
const stage=process.env.AURAFORGE_STEP, root=process.cwd(), main=path.join(root,'src/main')
if(stage==='main'){
 process.chdir(main)
 import('../../src/main/build.mjs').catch(e=>{console.error(e);process.exitCode=1})
}else if(stage==='renderer'){
 const ui=path.join(root,'src/renderer')
 process.chdir(ui)
 const load=createRequire(path.join(ui,'package.json'))
 const config=load('./webpack.config.cjs')({})
 config.parallelism=1
 config.plugins=[]
 config.devtool=false
 config.cache=false
 for(const rule of config.module.rules)for(const item of rule.use)if(item.loader==='ts-loader')item.options.transpileOnly=true
 load('webpack')(config,(e,s)=>{
 if(e)throw e
 if(s.hasErrors()){console.error(s.toString({all:false,errors:true}).slice(0,1500));process.exitCode=1}
 else console.log('Webpack complete. Warnings:',s.compilation.warnings.length)
 })
 }else if(stage==='preload'){
 process.chdir(path.join(root,'src/preload'))
 import('../../src/preload/build.mjs').catch(e=>{console.error(e);process.exitCode=1})
}else if(stage==='history'){
 require('./history-check.cjs')
 require('./recovery-check.cjs')
}else if(stage==='smoke'){
 process.env.AF_HISTORY_TEST='1'
 process.env.AURAFORGE_STEP='restart'
 require('../../AuraForgeData/DevTools/probe.cjs')
}else if(stage==='desktop'){
 for(const name of ['main.cjs','application.cjs','preload.cjs','renderer.js','index.html']){
  if(!fs.existsSync(path.join(main,'build',name)))throw Error('Missing '+name+'. Choose B to build first.')
 }
 const child=require('node:child_process').spawn(path.join(main,'node_modules/electron/dist/electron.exe'),[main],{cwd:main,stdio:'inherit'})
 child.on('exit',code=>{process.exitCode=code??1})
}else throw Error('Unknown step')

