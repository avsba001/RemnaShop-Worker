export async function init(db,sources){
  await db.prepare('CREATE TABLE IF NOT EXISTS shop_schema(version INTEGER PRIMARY KEY) STRICT').run();
  const {v}=await db.prepare('SELECT max(version) AS v FROM shop_schema').first();
  if(v>sources.length)throw Error('schema too new');
  const statements=[];
  for(let i=v??0;i<sources.length;i++){
    for(const stmt of sources[i].trim().split(/\r?\n(?=CREATE )/)){
      if(!/^CREATE (TABLE|TRIGGER) /.test(stmt))throw Error('unsupported schema');
      statements.push(db.prepare(stmt.replace(/^CREATE (TABLE|TRIGGER) /,'CREATE $1 IF NOT EXISTS ')));
    }
    statements.push(db.prepare('INSERT OR IGNORE INTO shop_schema VALUES (?)').bind(i+1));
  }
  if(statements.length)await db.batch(statements);
}
