const fs=require('node:fs')
const {open,hook}=require('./store')
const event=JSON.parse(fs.readFileSync(0,'utf8'))
try{
 const db=open()
 process.stdout.write(JSON.stringify(hook(db,event)))
 db.close()
}catch{
 if(event.hook_event_name==='PreToolUse')process.exitCode=2
}
