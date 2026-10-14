(() => {
  'use strict';
  globalThis.ZooApplicationDialogs?.create({
    key:'management',type:'management',endpoint:'/api/account/management-applications',fields:['idea','availability'],submitLabel:'提交申请',
    waiting:'所有管理已收到通知，等待回复即可。回复会出现在右上角的小铃铛中。',
    missingMessage:'请写下您想怎样参与小酒馆建设。',
    lengthMessage:'想法请控制在 1500 字内，可投入时间请控制在 100 字内。',
  });
})();
