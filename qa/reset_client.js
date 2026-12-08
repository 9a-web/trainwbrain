// Reset test client to a clean state (closes any in-progress sessions for the test client)
const { execSync } = require('child_process');
const tg = process.env.QA_TG || '960755865909';
const script = `
db.workout_sessions.find({athlete_telegram_id: NumberLong("${tg}"), status:"in_progress"}).forEach(s=>{
  print("closing", s.id, s.plan_id, s.date, s.mode||"");
  db.workout_sessions.updateOne({id:s.id},{$set:{status:"finished",live_status:"completed",paused:false,finished_at:new Date().toISOString(),_qa_closed:"reset before measured client walk"}});
});
`;
console.log(execSync(`mongosh --quiet trainwbrain_db --eval '${script.replace(/'/g, "'\\''")}'`).toString());
