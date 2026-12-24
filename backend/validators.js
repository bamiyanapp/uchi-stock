// issue #718: DynamoDBへの最初の書き込みより前に、入力の型・範囲を検証する。
const { HttpError } = require("./http-helpers");

const MAX_QUANTITY = 100000;
const DAY_MS = 24 * 60 * 60 * 1000;

function validateQuantity(quantity) {
  if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity <= 0 || quantity > MAX_QUANTITY) {
    throw new HttpError(400, "quantity must be a number greater than 0 and at most 100000");
  }
  return quantity;
}

function validateCurrentStock(currentStock) {
  if (typeof currentStock !== "number" || !Number.isFinite(currentStock) || currentStock < 0 || currentStock > MAX_QUANTITY) {
    throw new HttpError(400, "currentStock must be a number between 0 and 100000");
  }
  return currentStock;
}

function validateText(value, field, maxLength) {
  if (typeof value !== "string" || value.trim().length === 0 || value.trim().length > maxLength) {
    throw new HttpError(400, `${field} must be a string of 1 to ${maxLength} characters`);
  }
  return value.trim();
}

const validateName = (name) => validateText(name, "name", 100);
const validateUnit = (unit) => validateText(unit, "unit", 20);
const validateInvitationToken = (token) => validateText(token, "invitationToken", 100);

function validateMemo(memo) {
  if (memo === undefined || memo === null) return memo;
  if (typeof memo !== "string" || memo.length > 200) {
    throw new HttpError(400, "memo must be a string of at most 200 characters");
  }
  return memo;
}

// 省略時はundefinedを返し、呼び出し側が現在時刻を使う。
// 解釈可能な日付はtoISOString()で正規化し、1日以上未来（ちょうど1日を含む）は受け付けない。
function validateDate(date, now = new Date()) {
  if (date === undefined || date === null) return undefined;
  if (typeof date !== "string") {
    throw new HttpError(400, "date must be a date string");
  }
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime()) || parsed.getTime() - now.getTime() >= DAY_MS) {
    throw new HttpError(400, "date must be a valid date less than 1 day in the future");
  }
  return parsed.toISOString();
}

module.exports = {
  validateQuantity,
  validateCurrentStock,
  validateName,
  validateUnit,
  validateMemo,
  validateDate,
  validateInvitationToken,
};
