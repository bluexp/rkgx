export const genderLabels = { male: "男", female: "女", other: "其他" } as const;

export const provinces = [
  "北京", "天津", "河北", "山西", "内蒙古", "辽宁", "吉林", "黑龙江", "上海", "江苏", "浙江", "安徽", "福建",
  "江西", "山东", "河南", "湖北", "湖南", "广东", "广西", "海南", "重庆", "四川", "贵州", "云南", "西藏",
  "陕西", "甘肃", "青海", "宁夏", "新疆", "香港", "澳门", "台湾", "海外",
] as const;

type Gender = keyof typeof genderLabels;

export interface MemberProfileDetails {
  birth_month: string | null;
  gender: Gender | null;
  province: string | null;
  show_birth_month: number;
  show_gender: number;
  show_province: number;
  discoverable_by_number: number;
}

const defaultProfile: MemberProfileDetails = {
  birth_month: null, gender: null, province: null,
  show_birth_month: 0, show_gender: 0, show_province: 0, discoverable_by_number: 1,
};

export async function readMemberProfileDetails(db: D1Database, userId: string): Promise<MemberProfileDetails> {
  return await db.prepare(
    `SELECT birth_month, gender, province, show_birth_month, show_gender, show_province, discoverable_by_number
     FROM member_profile_details WHERE user_id = ?`
  ).bind(userId).first<MemberProfileDetails>() ?? defaultProfile;
}

export function parseMemberProfileDetails(form: FormData, latestMonth: string): MemberProfileDetails | null {
  const birthMonth = String(form.get("birthMonth") ?? "").trim();
  const gender = String(form.get("gender") ?? "");
  const province = String(form.get("province") ?? "");
  if (birthMonth && (!/^\d{4}-(0[1-9]|1[0-2])$/.test(birthMonth) || birthMonth < "1900-01" || birthMonth > latestMonth)) {
    return null;
  }
  if (gender && !Object.hasOwn(genderLabels, gender)) return null;
  if (province && !provinces.some(option => option === province)) return null;
  return {
    birth_month: birthMonth || null,
    gender: gender ? gender as Gender : null,
    province: province || null,
    show_birth_month: Number(form.get("showBirthMonth") === "on"),
    show_gender: Number(form.get("showGender") === "on"),
    show_province: Number(form.get("showProvince") === "on"),
    discoverable_by_number: Number(form.get("discoverableByNumber") === "on"),
  };
}

export function prepareMemberProfileDetailsUpdate(db: D1Database, userId: string, profile: MemberProfileDetails) {
  return db.prepare(
    `INSERT INTO member_profile_details
       (user_id, birth_month, gender, province, show_birth_month, show_gender, show_province, discoverable_by_number)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET birth_month = excluded.birth_month, gender = excluded.gender,
       province = excluded.province, show_birth_month = excluded.show_birth_month, show_gender = excluded.show_gender,
       show_province = excluded.show_province, discoverable_by_number = excluded.discoverable_by_number`
  ).bind(userId, profile.birth_month, profile.gender, profile.province,
    profile.show_birth_month, profile.show_gender, profile.show_province, profile.discoverable_by_number);
}
