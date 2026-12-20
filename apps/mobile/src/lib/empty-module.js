// Stand-in for Node built-ins that shared packages only touch on the server
// (e.g. node:zlib in @talos/datalog's zip reader; the app only writes zips).
module.exports = {};
