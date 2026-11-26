# frozen_string_literal: true
module Course::Gradebook
  def self.table_name_prefix
    "#{Course.table_name.singularize}_gradebook_"
  end

  # Splits 100 into `count` equal weights at 2dp; the last takes the rounding remainder so they
  # sum to exactly 100 (3 -> 33.33, 33.33, 33.34).
  def self.equal_weights(count)
    return [] unless count > 0

    share = (BigDecimal(100) / count).round(2)
    Array.new(count - 1, share) << (BigDecimal(100) - (share * (count - 1)))
  end
end
