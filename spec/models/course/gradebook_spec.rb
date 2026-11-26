# frozen_string_literal: true
require 'rails_helper'

RSpec.describe Course::Gradebook do
  describe '.equal_weights' do
    it 'returns no weights for no tabs' do
      expect(described_class.equal_weights(0)).to eq([])
    end

    it 'gives a lone tab the full 100' do
      expect(described_class.equal_weights(1).map(&:to_f)).to eq([100.0])
    end

    it 'splits evenly when 100 divides exactly' do
      expect(described_class.equal_weights(4).map(&:to_f)).to eq([25.0, 25.0, 25.0, 25.0])
    end

    it 'gives the rounding remainder to the last weight' do
      expect(described_class.equal_weights(3).map(&:to_f)).to eq([33.33, 33.33, 33.34])
      expect(described_class.equal_weights(6).map(&:to_f)).to eq(([16.67] * 5) + [16.65])
    end

    it 'always sums to exactly 100 at 2dp' do
      (1..40).each do |count|
        weights = described_class.equal_weights(count)
        expect(weights.sum).to eq(100), "expected #{count} weights to sum to 100"
        expect(weights).to all(satisfy { |w| w.round(2) == w })
      end
    end
  end
end
