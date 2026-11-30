const kwik = require('./kwik');
const vidneo = require('./vidneo');
const filemoon = require('./filemoon');

module.exports = {
  ...kwik,
  ...vidneo,
  ...filemoon,
  kwik,
  vidneo,
  filemoon
};
