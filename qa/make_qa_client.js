// Create an isolated QA client + coach link + cloned plan. Idempotent.
const { execSync } = require('child_process');
const TG = '999000111222';
const COACH = '953488276686';
const SRC_PLAN = 'cef51c25-5387-4e3f-bab5-0de507f49ef8';
const PLAN_ID = 'qaclient-plan-0001';

const js = `
const TG = NumberLong("${TG}"), COACH = NumberLong("${COACH}");
db.users.updateOne({telegram_id:TG},{$set:{
  telegram_id:TG, first_name:"QA Клиент", last_name:"Тест", roles:["athlete"],
  active_mode:"athlete", access_tier:"coach_managed",
  coach_telegram_id:COACH, onboarded_at:new Date().toISOString(),
  created_at:new Date().toISOString(), updated_at:new Date().toISOString(),
  _qa_fixture:true
}},{upsert:true});
db.coach_links.updateOne({coach_telegram_id:COACH, athlete_telegram_id:TG},
  {$set:{coach_telegram_id:COACH, athlete_telegram_id:TG, status:"active", created_at:new Date().toISOString(), _qa_fixture:true}},{upsert:true});
// clone the plan for this athlete
const src = db.plans.findOne({id:"${SRC_PLAN}"});
if (src) {
  const clone = Object.assign({}, src);
  delete clone._id;
  clone.id = "${PLAN_ID}";
  clone.athlete_telegram_id = TG;
  clone.coach_telegram_id = COACH;
  clone.name = "QA · " + (src.name||"План");
  clone._qa_fixture = true;
  db.plans.updateOne({id:"${PLAN_ID}"},{$set:clone},{upsert:true});
  print("plan cloned:", clone.name, "weeks:", (clone.weeks||[]).length);
}
db.user_sessions.updateOne({session_token:"QA_client_fixture"},{$set:{
  session_token:"QA_client_fixture", telegram_id:TG,
  created_at:new Date(), expires_at:new Date(Date.now()+30*864e5)
}},{upsert:true});
print("user:", db.users.countDocuments({telegram_id:TG}),
      "| link:", db.coach_links.countDocuments({coach_telegram_id:COACH, athlete_telegram_id:TG}),
      "| plan:", db.plans.countDocuments({id:"${PLAN_ID}"}),
      "| sessions:", db.workout_sessions.countDocuments({athlete_telegram_id:TG}));
`;
console.log(execSync(`mongosh --quiet trainwbrain_db --eval '${js.replace(/'/g, "'\\''")}'`).toString());
