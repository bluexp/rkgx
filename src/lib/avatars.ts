const definitions = [
  { key: "male", label: "男生", names: ["侧分短发", "圆框眼镜", "卷发青年", "清爽寸头", "银发先生", "针织帽", "络腮胡", "长发眼镜"] },
  { key: "female", label: "女生", names: ["齐耳短发", "丸子头", "波浪长发", "银发女士", "蓬松卷发", "低马尾", "栗色短发", "双麻花辫"] },
  { key: "animal", label: "动物", names: ["橘猫", "柴犬", "大熊猫", "白兔", "赤狐", "猫头鹰", "水獭", "考拉"] },
];

export const AVATAR_DIRECTORY = "/media/avatars/v1";

export const avatarGroups = definitions.map(({ key, label, names }, groupIndex) => ({
  key, label,
  avatars: names.map((name, i) => {
    const id = `${key}-${i + 1}`;
    return { id, name, url: `${AVATAR_DIRECTORY}/${id}.webp`, column: i % 4, row: groupIndex * 2 + Math.floor(i / 4) };
  }),
}));

const avatars = avatarGroups.flatMap(group => group.avatars);

export function avatarById(id?: string) {
  return avatars.find(avatar => avatar.id === id);
}

export function avatarByUrl(url?: string) {
  return avatars.find(avatar => avatar.url === url);
}
