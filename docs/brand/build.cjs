const fs=require('node:fs'), {execFileSync:run}=require('node:child_process')
const sharp=require('./.build/node_modules/sharp'), prompts=require('./prompts.json')
const names=['Atalanta','Winged Flight','Pole Star','Full Draw','Alpha','Golden Hind','Iris','Sagittarius','Dead Centre']
const ids=names.map(n=>n.toLowerCase().replaceAll(' ','-'))
const path=d=>`<path fill-rule="evenodd" d="${d}"/>`
const line=(d,w)=>`<path fill="none" stroke="currentColor" stroke-width="${w}" d="${d}"/>`
const ring=(r,w,x=8,y=8)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="currentColor" stroke-width="${w}"/>`
const star=(x,y,r)=>`<g transform="translate(${x} ${y}) scale(${r/4})">${path('M0 -4Q.6 -.6 4 0Q.6 .6 0 4Q-.6 .6 -4 0Q-.6 -.6 0 -4')}</g>`
function draw(i,tiny){
 switch(i){
 case 1:return path('M1 15L2 12Q0 10 0 6Q3 7 4 10L9.5 4.5L6 4L15.8 .2L12 10L11.5 6.5L6 12Q9 13 10 16Q6 16 4 14Z')+(tiny?'':star(5,1.9,1.8)+path('M1 4Q4 5 5 8Q2 7 1 4M8 11Q11 12 12 15Q9 14 8 11'))
 case 2:return ring(7,tiny?1.9:1.55)+ring(4.15,tiny?1.35:1.05)+star(8,8,tiny?3.1:3.25)
 case 3:return line('M4 .6L1 8L4 15.4',tiny?1.2:.72)+path('M3 0Q16 8 3 16Q11 8 3 0')+path('M0 7H11L10 4.5L16 8L10 11.5L11 9H0Z')+(tiny?'':star(13.5,2,1.8))
 case 4:return path('M8 0L15.8 15L9 12V16H7V12L.2 15ZM8 5L5.6 10H10.4Z')+(tiny?'':star(8,8.35,1.2))
 case 5:return ring(3.15,1.6,8,5)+ring(.7,1.3,8,5)+path('M0 0Q1 7 5 9L8 10L11 9Q15 7 16 0L13.8 4L13.3 0Q12 5 12 6L10 8H6L4 6Q4 5 2.7 0L2.2 4ZM2 9L6 10H10L14 9L11 12L9 16H7L5 12Z')
 case 6:return path('M0 8Q8 -3 16 8Q8 19 0 8M2.4 8Q8 .9 13.6 8Q8 15.1 2.4 8')+ring(3.25,1.45)+ring(.8,1.45)+(tiny?'':star(8,1.6,1.6)+star(8,14.4,1.6))
 case 7:return path('M.4 14L5.3 9.1L2 5.8L3.7 4.1L7 7.4L11.3 3.1L7 3L8.4 1H15V7.6L13 9L12.9 4.7L8.6 9L11.9 12.3L10.2 14L6.9 10.7L2 15.6Z')+(tiny?'':star(3.5,1.8,1.6)+star(14.3,12.3,1.5))
 case 8:return line('M7.5 1.6A6.8 6.8 0 1 0 14.4 8.5M7 5A3.6 3.6 0 1 0 11 9',tiny?1.9:1.55)+path('M6 10L7.3 5.3L8.3 6.3L11 3.6V1.7L13 0V3H16L14.3 5H12.4L9.7 7.7L10.7 8.7Z')
 }}
const site='.build/site/',ref='.build/atalanta/'
fs.mkdirSync(site,{recursive:true})
run('unzip',['-oq','.build/atalanta.zip','-d',ref])
const read=f=>fs.readFileSync(f,'utf8')
async function build(){
 let html=''
 for(const [i,id] of ids.entries()){
 const dir='.build/'+id+'/'
 fs.mkdirSync(dir,{recursive:true})
 if(i){
 fs.copyFileSync('.build/art/'+i+'.png',dir+'art.png')
 fs.writeFileSync(dir+'prompt.txt',prompts[i-1])
 for(const mode of ['dark','light']){
 const color=mode==='dark'?'#f3bf60':'#996114'
 const mark=t=>`<g color="${color}" fill="${color}">${draw(i,t)}</g>`
 for(const size of [16,32,512]){
 const f=dir+mode+'-'+size, tile=size===512
 const inner=tile?`<rect width="24" height="24" fill="${mode==='dark'?'#060d2a':'#fff6df'}"/><g transform="translate(4 4)">${mark(false)}</g>`:mark(size===16)
 const v=tile?24:16
 fs.writeFileSync(f+'.svg',`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${v} ${v}">${inner}</svg>`)
 await sharp(f+'.svg').png().toFile(f+'.png')
 }
 const lock=mode+'-lockup.svg'
 fs.writeFileSync(dir+lock,read(ref+lock).replace(/<path.*?(?=<g fill="[^"]+"><g transform="translate\(19)/,mark(false)))
 }
 const logo=await sharp(dir+'dark-lockup.svg').resize(536).png().toBuffer()
 await sharp(dir+'art.png').resize(1600,900).composite([{input:logo,left:92,top:392}]).png().toFile(dir+'cover.png')
 await sharp(dir+'cover.png').resize(1440).webp({quality:90}).toFile(dir+'preview.webp')
 }
 await sharp(dir+"art.png").resize(720).webp().toFile(site+id+"-wall.webp")
 fs.copyFileSync(dir+'preview.webp',site+id+'.webp')
 run('zip',['-qj',site+id+'.zip',...fs.readdirSync(dir).map(f=>dir+f)])
 const svg=(name)=>'<img alt="" src="data:image/svg+xml;base64,'+fs.readFileSync(dir+name+'.svg').toString('base64')+'">'
 const icon=svg('dark-512')
 const panel=m=>`<div class="${m}"><div class="sizes">${[16,32,512].map(n=>`<span>${svg(m+'-'+n)}<small>${n}</small></span>`).join('')}</div>${svg(m+'-lockup')}</div>`
 if([0,1,5].includes(i))html+=`<h2 id="g${i}">${i===0?'Reference':i===1?'Atalanta, sharpened':'Atalanta family, open'}</h2>`
 html+=`<section id="${id}"><header><b>0${i}</b><h3>${names[i]}</h3><a href="${id}.zip" download>Sources ↓</a></header>
 <div class="grid"><img class="cover" src="${id}.webp" alt="${names[i]} cover"><aside style="--wall:url(${id}-wall.webp)">
 <div class="phone"><strong>9:41 <i></i> ▮▮▮ ◒ ▰</strong><div class="apps"><span><em>13</em>Calendar</span><span><em>✿</em>Photos</span><span>${icon}aimeros</span><span><em>◷</em>Clock</span></div></div>
 <div class="browser"><div>● ● ● <span>${svg('light-16')} aimeros <u>×</u></span> ＋</div></div></aside></div>
 <article>${panel('dark')}${panel('light')}</article></section>`
 }
 fs.writeFileSync(site+'index.html',read('gallery.html').replace('<!--sets-->',html).replace('<!--nav-->',ids.map((id,i)=>`<a href="#${id}" title="${names[i]}"><img alt="${names[i]}" src="data:image/svg+xml;base64,${fs.readFileSync('.build/'+id+'/dark-16.svg').toString('base64')}"></a>`).join('')))
}
build()
