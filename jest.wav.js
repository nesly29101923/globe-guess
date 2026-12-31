const path = require('path');
/** In tests a sound file is just its own name, such as 'tap'. */
module.exports = { process: (_text, file) => ({ code: `module.exports = ${JSON.stringify(path.basename(file, '.wav'))};` }) };
